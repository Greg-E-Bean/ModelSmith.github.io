      // ── Layer masks ─────────────────────────────────────────────────────────
      // A mask is a separate canvas whose alpha gates the layer at composite time
      // (see composite()). Painting on the mask is done by temporarily pointing the
      // layer's own canvas/ctx at the mask — so the entire brush pipeline works on
      // it unchanged — and swapping back when you stop editing the mask.
      let maskEditing = false;
      let maskEditLayerId = null;   // which layer's mask we're editing (may differ from active)
      // Exit mask editing safely, restoring whichever layer we swapped — not just
      // whatever is active now, since the active layer can change underneath us.
      function exitMaskEdit() {
        if (!maskEditing) return;
        const l = layers.find(x => x.id === maskEditLayerId);
        if (l) restoreFromMask(l);
        maskEditing = false; maskEditLayerId = null;
        syncMaskButton();
      }
      function ensureMask(l) {
        if (l.mask) return;
        const m = document.createElement('canvas'); m.width = W; m.height = H;
        const mx = m.getContext('2d', { willReadFrequently: true });
        mx.fillStyle = '#fff'; mx.fillRect(0, 0, W, H);   // white = fully visible
        l.mask = m; l.maskCtx = mx; l._maskRev = (l._maskRev || 0) + 1;
      }
      function addMask() {
        const l = active(); if (!l) return;
        if (l.mask) return banner('This layer already has a mask.');
        ensureMask(l); touch(l);
        composite(); pushHistory('Added mask'); renderLayerList();
        banner('Mask added — turn on "Edit mask" and paint black to hide.');
      }
      function toggleMaskPaint() {
        const l = active(); if (!l) return;
        if (!l.mask) { addMask(); }
        maskEditing = !maskEditing;
        if (maskEditing) {
          // point the layer's drawing surface at the mask
          l._realCanvas = l.canvas; l._realCtx = l.ctx;
          l.canvas = l.mask; l.ctx = l.maskCtx;
          maskEditLayerId = l.id;
          banner('Editing mask — black hides, white reveals. Turn off to paint the layer again.');
        } else {
          restoreFromMask(l);
          maskEditLayerId = null;
          banner('Back to painting the layer.');
        }
        const btn = $('pl-mask-paint');
        if (btn) { btn.classList.toggle('active', maskEditing); btn.textContent = maskEditing ? 'Editing mask ✓' : 'Edit mask'; }
        renderLayerList();
      }
      function syncMaskButton() {
        const btn = $('pl-mask-paint');
        if (btn) { btn.classList.toggle('active', maskEditing); btn.textContent = maskEditing ? 'Editing mask ✓' : 'Edit mask'; }
      }
      function restoreFromMask(l) {
        if (l._realCanvas) { l.canvas = l._realCanvas; l.ctx = l._realCtx; l._realCanvas = null; l._realCtx = null; }
      }
      function invertMask() {
        const l = active(); if (!l || !l.mask) return banner('No mask on this layer.');
        const img = l.maskCtx.getImageData(0, 0, W, H); const d = img.data;
        for (let i = 0; i < d.length; i += 4) { d[i]=255-d[i]; d[i+1]=255-d[i+1]; d[i+2]=255-d[i+2]; }
        l.maskCtx.putImageData(img, 0, 0); l._maskRev = (l._maskRev || 0) + 1; touch(l);
        composite(); pushHistory('Inverted mask'); banner('Mask inverted.');
      }
      function applyMask() {
        const l = active(); if (!l || !l.mask) return banner('No mask to apply.');
        exitMaskEdit();     // stop editing first
        // bake: multiply the layer by the mask's luminance, then discard the mask
        const real = l.canvas;
        const rx = real.getContext('2d');
        if (l.kind === 'adjust') return banner('An adjustment keeps its mask. Paint on the mask to change it.');
        if (l.kind === 'vector') l.shapes = [], l.kind = 'raster';       // the result can only be pixels
        l.texts = []; l._paint = null;
        rx.globalCompositeOperation = 'destination-in';
        rx.drawImage(maskAlpha(l), 0, 0);
        rx.globalCompositeOperation = 'source-over';
        l.mask = null; l.maskCtx = null; touch(l);
        syncMaskButton();
        composite(); pushHistory('Applied mask'); renderLayerList();
        banner('Mask baked into the layer.');
      }
      function deleteMask() {
        const l = active(); if (!l || !l.mask) return banner('No mask to delete.');
        exitMaskEdit();
        l.mask = null; l.maskCtx = null; touch(l);
        syncMaskButton();
        composite(); pushHistory('Deleted mask'); renderLayerList();
        banner('Mask removed — layer is fully visible again.');
      }


