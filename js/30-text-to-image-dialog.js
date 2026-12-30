
    // ── Image from text: the window ───────────────────────────────────────────
    // Two ways to make the picture:
    //  • Built in — the drawing code in 29-text-to-image.js. Always available.
    //  • Local AI — optional. If the user runs a Stable Diffusion program on this
    //    computer that offers the common "sdapi" interface (AUTOMATIC1111, Forge,
    //    SD.Next…), the prompt goes to it. Only addresses on this computer are
    //    accepted, here and by the page's Content-Security-Policy, so prompts never
    //    leave the machine.
    (function () {
      const KEY = 'modelsmith_t2i_v1';
      const $ = (id) => document.getElementById(id);
      const EXAMPLES = ['a red house and two trees at sunset', 'three orange fish underwater', 'a rocket in space', 'a cat, line art', 'honeycomb pattern in gold and black', 'a gear logo'];
      let prefs = { engine: 'builtin', url: 'http://127.0.0.1:7860', style: 'auto' };
      try { Object.assign(prefs, JSON.parse(localStorage.getItem(KEY) || '{}')); } catch (e) {}
      const savePrefs = () => { try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch (e) {} };
      let result = null, seed = 1, busy = null;      // busy: AbortController of a running AI request

      const say = (msg, warn) => { const s = $('t2i-status'); s.textContent = msg; s.classList.toggle('warn', !!warn); };
      function size() {
        const [w, h] = $('t2i-size').value === 'canvas' ? [Paint.size().W, Paint.size().H] : $('t2i-size').value.split('x').map(Number);
        const k = Math.min(1, 2048 / Math.max(w, h));       // plenty for a layer, and keeps drawing instant
        return { width: Math.round(w * k), height: Math.round(h * k) };
      }
      function show(canvas) {
        const view = $('t2i-preview');
        view.width = canvas.width; view.height = canvas.height;
        view.getContext('2d').drawImage(canvas, 0, 0);
        ['t2i-again', 't2i-layer', 't2i-3d'].forEach(id => { $(id).disabled = false; });
      }

      function drawBuiltin(prompt, style) { return TextToImage.generate(prompt, { ...size(), style: style || $('t2i-style').value, seed }); }

      function localAddress() {
        let u;
        try { u = new URL($('t2i-url').value.trim()); } catch (e) { throw new Error('That address isn’t valid. It normally looks like http://127.0.0.1:7860'); }
        if (u.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(u.hostname)) throw new Error('Only a program on this computer can be used (an address starting http://127.0.0.1 or http://localhost).');
        return u.origin;
      }
      async function drawAI(prompt) {
        const base = localAddress(), { width, height } = size();
        const k = 768 / Math.max(width, height), snap = (v) => Math.max(256, Math.round(v * k / 64) * 64);
        busy = new AbortController();
        let res;
        try {
          res = await fetch(base + '/sdapi/v1/txt2img', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: busy.signal,
            body: JSON.stringify({ prompt, steps: 20, width: snap(width), height: snap(height), seed: -1 }) });
        } catch (e) {
          if (e.name === 'AbortError') throw e;
          throw new Error('Couldn’t reach the AI program at ' + base + '. Check it is running with its API switched on and that it allows this page (see “How to set this up”).');
        }
        if (!res.ok) throw new Error(res.status === 404 ? 'That program is running but its API is off. Start it with --api.' : 'The AI program reported an error (' + res.status + ').');
        const data = await res.json();
        if (!data.images || !data.images[0]) throw new Error('The AI program didn’t return a picture.');
        const img = new Image();
        img.src = 'data:image/png;base64,' + String(data.images[0]).replace(/^data:[^,]*,/, '');
        await img.decode();
        const cv = document.createElement('canvas'); cv.width = img.naturalWidth; cv.height = img.naturalHeight;
        cv.getContext('2d').drawImage(img, 0, 0);
        return { canvas: cv, ai: true };
      }

      async function run() {
        if (busy) { busy.abort(); return; }
        const prompt = $('t2i-prompt').value.trim();
        if (!prompt) { say('Type what you’d like to see first.', true); $('t2i-prompt').focus(); return; }
        try {
          if (prefs.engine === 'ai') {
            say('Your local AI is drawing — this can take a minute or more…');
            $('t2i-go').textContent = 'Cancel';
            result = await drawAI(prompt);
            say('Drawn by your local AI program.');
          } else {
            result = drawBuiltin(prompt);
            const skipped = result.unknown.length ? ' I don’t know: ' + result.unknown.join(', ') + '.' : '';
            if (!result.recognised) say('I didn’t recognise anything I can draw, so here is an abstract picture.' + skipped, true);
            else say('Drew: ' + result.drew + '.' + skipped, !!skipped);
          }
          result.prompt = prompt;
          show(result.canvas);
        } catch (e) {
          if (e.name === 'AbortError') say('Cancelled.');
          else { console.warn('Image from text:', e); say(e.message, true); }
        } finally { busy = null; $('t2i-go').textContent = 'Create picture'; }
      }

      const title = (p) => p.length > 32 ? p.slice(0, 31) + '…' : p;
      function addAsLayer() {
        const { canvas, prompt } = result;
        close();
        Paint.setMode('paint');
        // The studio loads its saved artwork the first time it's shown; adding the
        // layer before that finishes would see it overwritten.
        const began = Date.now();
        (function whenReady() {
          if (!Paint._layers().length && Date.now() - began < 5000) return void setTimeout(whenReady, 50);
          Paint.placeCanvas(canvas, title(prompt));
        })();
      }
      function makeSolid() {
        const raised = $('t2i-3dmode').value === 'relief';
        // The built-in artist redraws the picture in the form that converts best; an
        // AI picture is used as it is.
        const cv = result.ai ? result.canvas : drawBuiltin(result.prompt, raised ? 'relief' : 'silhouette').canvas;
        cv.toBlob((blob) => {
          const pick = (sel) => { const b = document.querySelector(sel); if (b) b.click(); };
          pick('#img3d-mode [data-mode="' + (raised ? 'relief' : 'outline') + '"]');
          pick('#img3d-polarity [data-pol="dark"]');
          $('img3d-invert').checked = true;               // light = high
          close();
          Paint.setMode('model');
          importImageTo3D(new File([blob], title(result.prompt) + '.png', { type: 'image/png' }));
        }, 'image/png');
      }

      function syncEngine() {
        document.querySelectorAll('#t2i-engine .toggle-btn').forEach(b => b.classList.toggle('active', b.dataset.engine === prefs.engine));
        const ai = prefs.engine === 'ai';
        $('t2i-ai').style.display = ai ? '' : 'none';
        $('t2i-builtin').style.display = ai ? 'none' : '';
        $('t2i-again').style.display = ai ? 'none' : '';
      }
      function wire() {
        const st = $('t2i-style');
        TextToImage.styles.forEach(([v, label]) => st.add(new Option(label, v)));
        st.value = prefs.style; if (!st.value) st.value = 'auto';
        st.onchange = () => { prefs.style = st.value; savePrefs(); if (result && !result.ai) run(); };
        $('t2i-url').value = prefs.url;
        $('t2i-url').onchange = () => { prefs.url = $('t2i-url').value.trim(); savePrefs(); };
        document.querySelectorAll('#t2i-engine .toggle-btn').forEach(b => { b.onclick = () => { prefs.engine = b.dataset.engine; savePrefs(); syncEngine(); }; });
        EXAMPLES.forEach(t => { const b = document.createElement('button'); b.className = 't2i-chip'; b.textContent = t; b.onclick = () => { $('t2i-prompt').value = t; run(); }; $('t2i-examples').appendChild(b); });
        $('t2i-words').textContent = 'Things: ' + TextToImage.things().join(', ') + '. Places: ' + TextToImage.places().join(', ') + '. Patterns: ' + TextToImage.patterns().join(', ') +
          '. Add colours, sizes (tiny, big…), numbers, and “on the left” or “on the right”.';
        $('t2i-origin').textContent = location.origin;
        $('t2i-go').onclick = run;
        $('t2i-again').onclick = () => { seed++; run(); };
        $('t2i-prompt').onkeydown = (e) => { e.stopPropagation(); if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!busy) run(); } else if (e.key === 'Escape') close(); };
        $('t2i-layer').onclick = addAsLayer;
        $('t2i-3d').onclick = makeSolid;
        $('t2i-close').onclick = $('t2i-backdrop').onclick = close;
        syncEngine();
      }
      function open() { $('t2i-backdrop').classList.add('open'); $('t2i-dialog').classList.add('open'); setTimeout(() => $('t2i-prompt').focus(), 30); }
      function close() { if (busy) busy.abort(); $('t2i-backdrop').classList.remove('open'); $('t2i-dialog').classList.remove('open'); }
      window.openTextToImage = open;
      if (document.readyState !== 'loading') wire(); else document.addEventListener('DOMContentLoaded', wire);
    })();
