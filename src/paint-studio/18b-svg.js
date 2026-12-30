      // ── SVG: the format Illustrator, Inkscape and laser cutters share ────────
      const n2 = (v) => String(Math.round(v * 100) / 100);
      const xml = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
      function svgPathData(s) {
        return contours(toPath(s)).map(({ pts, closed }) => {
          let d = 'M' + n2(pts[0].x) + ' ' + n2(pts[0].y);
          for (let i = 1; i < pts.length + (closed ? 1 : 0); i++) {
            const a = pts[i - 1], b = pts[i % pts.length];
            if (a.ox == null && b.ix == null) { if (i < pts.length) d += 'L' + n2(b.x) + ' ' + n2(b.y); }
            else d += 'C' + [a.ox ?? a.x, a.oy ?? a.y, b.ix ?? b.x, b.iy ?? b.y, b.x, b.y].map(n2).join(' ');
          }
          return d + (closed ? 'Z' : '');
        }).join('');
      }
      // Shapes are written as shapes. Anything made of pixels goes in as a picture.
      function svgExport(only) {
        const out = [`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`];
        layers.forEach(l => {
          if (l.kind === 'group' || (only ? l !== only : !effVisible(l))) return;
          const css = l.blend && l.blend !== 'source-over' ? ` style="mix-blend-mode:${xml(l.blend)}"` : '', open = `<g id="${xml(l.id)}"${effOpacity(l) < 1 ? ` opacity="${n2(effOpacity(l))}"` : ''}${css}><title>${xml(l.name)}</title>`;
          if (l.kind === 'adjust') return;
          if (l.kind === 'vector' && !l.mask && !l.clip && !fxActive(l)) {
            out.push(open);
            l.shapes.forEach(s => {
              const stroke = s.strokeOn !== false ? ` stroke="${xml(s.stroke || '#000')}" stroke-width="${n2(s.width || 2)}" stroke-linecap="round" stroke-linejoin="round"${s.dash ? ` stroke-dasharray="${dashOf(s).map(n2).join(' ')}"` : ''}` : '';
              out.push(`<path d="${svgPathData(s)}" fill="${s.fill && s.fill !== 'transparent' ? xml(s.fill) : 'none'}"${stroke}${s.opacity != null && s.opacity < 1 ? ` opacity="${n2(s.opacity)}"` : ''}/>`);
            });
            out.push('</g>');
          } else if (layerBounds(l)) {
            const c = document.createElement('canvas'); c.width = W; c.height = H;
            const keep = [l.opacity, l.blend, l.groupId, l.visible]; l.opacity = 1; l.blend = 'source-over'; l.groupId = null; l.visible = true;
            try { drawLayerTo(c.getContext('2d'), l); } finally { [l.opacity, l.blend, l.groupId, l.visible] = keep; }
            out.push(open + `<image width="${W}" height="${H}" xlink:href="${c.toDataURL()}"/></g>`);
          }
        });
        return out.join('\n') + '\n</svg>\n';
      }

      // Reading: every outline in the file becomes a path you can edit.
      function placeSVG(f) {
        const fail = () => banner('Couldn’t find any shapes in that SVG file.');
        f.text().then((text) => {
          const doc = new DOMParser().parseFromString(text, 'image/svg+xml'), root = doc.documentElement;
          if (!root || root.nodeName !== 'svg' || doc.querySelector('parsererror')) return fail();
          // It has to be on the page to be measured. Keep only plain drawing parts,
          // so nothing in the file can run or load anything.
          root.querySelectorAll('script, foreignObject, image, use, animate, animateTransform, set, a, iframe, style[src]').forEach(n => n.remove());
          [root, ...root.querySelectorAll('*')].forEach(n => [...n.attributes].forEach(a => { if (/^on/i.test(a.name) || /href$/i.test(a.name) || /url\s*\(\s*['"]?\s*(?!#)/i.test(a.value)) n.removeAttribute(a.name); }));
          root.querySelectorAll('style').forEach(n => { if (/@import|url\s*\(/i.test(n.textContent)) n.remove(); });
          const host = document.createElement('div'); host.style.cssText = 'position:absolute;left:-99999px;top:0;width:1px;height:1px;overflow:hidden;visibility:hidden';
          const shadow = host.attachShadow({ mode: 'open' }), svg = document.importNode(root, true); shadow.appendChild(svg); document.body.appendChild(host);
          const shapes = [];
          try {
            const vb = svg.viewBox.baseVal, bw = vb && vb.width || parseFloat(svg.getAttribute('width')) || W, bh = vb && vb.height || parseFloat(svg.getAttribute('height')) || H;
            svg.setAttribute('width', bw); svg.setAttribute('height', bh); svg.setAttribute('viewBox', [vb && vb.width ? vb.x : 0, vb && vb.width ? vb.y : 0, bw, bh].join(' '));
            const k = Math.min(W / bw, H / bh, 1), ox = (W - bw * k) / 2, oy = (H - bh * k) / 2;
            svg.querySelectorAll('path, rect, circle, ellipse, line, polyline, polygon').forEach(n => {
              if (n.closest('defs, clipPath, mask, pattern, symbol, marker')) return;
              const st = getComputedStyle(n); if (st.display === 'none') return;
              const m = n.getCTM(); if (!m) return;
              const at = (x, y) => ({ x: (m.a * x + m.c * y + m.e) * k + ox, y: (m.b * x + m.d * y + m.f) * k + oy });
              const list = svgContours(n).filter(c => c.pts.length > 1); if (!list.length) return;
              const col = (v) => { if (!v || v === 'none') return null; const q = /rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[,/ ]+([\d.]+))?/.exec(v); if (!q) return '#808080'; if (q[4] === '0') return null; return '#' + [1, 2, 3].map(i => hex2(Math.round(+q[i]))).join(''); };
              const fill = n.nodeName === 'line' ? null : col(st.fill), stroke = col(st.stroke), sw = parseFloat(st.strokeWidth);
              if (!fill && !(stroke && sw)) return;
              let op = 1; for (let q = n; q && q !== svg; q = q.parentElement) op *= parseFloat(getComputedStyle(q).opacity);
              const base = { type: 'path', fill: fill || 'transparent', stroke: stroke || '#000000', strokeOn: !!(stroke && sw), width: Math.max(0.1, (sw || 1) * k * Math.sqrt(Math.abs(m.a * m.d - m.b * m.c))) };
              if (op < 1) base.opacity = op;
              const all = list.map(c => ({ closed: c.closed, pts: c.pts.map(p => mapPt(p, at)) }));
              if (fill || all.every(c => c.closed)) { const s = { ...base, pts: all[0].pts, closed: all[0].closed || all.length > 1 }; if (all.length > 1) { s.more = all.slice(1).map(c => c.pts); if (st.fillRule === 'evenodd') s.rule = 'evenodd'; } shapes.push(s); }
              else all.forEach(c => shapes.push({ ...base, pts: c.pts, closed: c.closed }));
            });
          } finally { host.remove(); }
          if (!shapes.length) return fail();
          const l = makeLayer((f.name || 'Drawing').replace(/\.svg$/i, ''), 'vector'); l.shapes = shapes; renderVector(l); insertLayer(l); pushHistory('Opened SVG');
          setTool('objsel'); setObjects([]); banner(`Opened ${shapes.length} shape${shapes.length > 1 ? 's' : ''}. Click one to change it.`);
        }).catch(fail);
      }
      // Any SVG outline as lists of points with curve handles.
      function svgContours(n) {
        const g = (a) => { const v = n[a] && n[a].baseVal; return v && v.value != null ? v.value : 0; }, out = [];
        const box = (type, x, y, w, h, r) => { const p = toPath({ type, x1: x, y1: y, x2: x + w, y2: y + h, radius: r }); out.push({ pts: p.pts, closed: true }); };
        switch (n.nodeName) {
          case 'rect': if (g('width') && g('height')) box('rect', g('x'), g('y'), g('width'), g('height'), Math.max(g('rx'), g('ry'))); return out;
          case 'circle': box('ellipse', g('cx') - g('r'), g('cy') - g('r'), 2 * g('r'), 2 * g('r')); return out;
          case 'ellipse': box('ellipse', g('cx') - g('rx'), g('cy') - g('ry'), 2 * g('rx'), 2 * g('ry')); return out;
          case 'line': return [{ pts: [{ x: g('x1'), y: g('y1') }, { x: g('x2'), y: g('y2') }], closed: false }];
          case 'polyline': case 'polygon': return [{ pts: [...n.points].map(p => ({ x: p.x, y: p.y })), closed: n.nodeName === 'polygon' }];
        }
        // Path data: M L H V C S Q T A Z, in either case.
        const tok = (n.getAttribute('d') || '').match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) || [];
        const NEED = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };
        let i = 0, cmd = '', x = 0, y = 0, sx = 0, sy = 0, cur = null, lc = null, lq = null;
        const to = (nx, ny, c1, c2) => {
          if (!cur) { cur = { pts: [{ x, y }], closed: false }; out.push(cur); }
          const p = { x: nx, y: ny }; if (c1) { const a = cur.pts[cur.pts.length - 1]; a.ox = c1[0]; a.oy = c1[1]; p.ix = c2[0]; p.iy = c2[1]; } cur.pts.push(p); x = nx; y = ny;
        };
        while (i < tok.length) {
          if (/[a-zA-Z]/.test(tok[i])) cmd = tok[i++]; else if (!cmd || /z/i.test(cmd)) break;
          const C = cmd.toUpperCase(), rel = cmd !== C, need = NEED[C]; if (need == null) break;
          let a;
          if (C === 'A') {       // the two flags may be written without spaces
            a = []; for (let k = 0; k < 7 && i < tok.length; k++) {
              if ((k === 3 || k === 4) && /^[01]./.test(tok[i])) { a.push(+tok[i][0]); tok[i] = tok[i].slice(1); } else a.push(+tok[i++]);
            }
          } else { a = tok.slice(i, i + need).map(Number); i += need; }
          if (a.length < need || a.some(isNaN)) break;
          const ax = (v) => rel ? v + x : v, ay = (v) => rel ? v + y : v; let nc = null, nq = null;
          if (C === 'M') { x = ax(a[0]); y = ay(a[1]); sx = x; sy = y; cur = { pts: [{ x, y }], closed: false }; out.push(cur); cmd = rel ? 'l' : 'L'; }
          else if (C === 'L') to(ax(a[0]), ay(a[1])); else if (C === 'H') to(ax(a[0]), y); else if (C === 'V') to(x, ay(a[0]));
          else if (C === 'C' || C === 'S') {
            const c1 = C === 'C' ? [ax(a[0]), ay(a[1])] : lc ? [2 * x - lc[0], 2 * y - lc[1]] : [x, y], o = C === 'C' ? 2 : 0, c2 = [ax(a[o]), ay(a[o + 1])];
            to(ax(a[o + 2]), ay(a[o + 3]), c1, c2); nc = c2;
          } else if (C === 'Q' || C === 'T') {
            const q = C === 'Q' ? [ax(a[0]), ay(a[1])] : lq ? [2 * x - lq[0], 2 * y - lq[1]] : [x, y], o = C === 'Q' ? 2 : 0, ex = ax(a[o]), ey = ay(a[o + 1]);
            to(ex, ey, [x + (q[0] - x) * 2 / 3, y + (q[1] - y) * 2 / 3], [ex + (q[0] - ex) * 2 / 3, ey + (q[1] - ey) * 2 / 3]); nq = q;
          } else if (C === 'A') arcTo(x, y, a[0], a[1], a[2], a[3], a[4], ax(a[5]), ay(a[6])).forEach(q => to(q[4], q[5], [q[0], q[1]], [q[2], q[3]]));
          else if (C === 'Z' && cur) {
            const f = cur.pts[0], e = cur.pts[cur.pts.length - 1];
            if (cur.pts.length > 2 && Math.hypot(f.x - e.x, f.y - e.y) < 1e-3) { if (e.ix != null) { f.ix = e.ix; f.iy = e.iy; } cur.pts.pop(); }
            cur.closed = true; x = sx; y = sy; cur = null;
          }
          lc = nc; lq = nq;
        }
        return out;
      }
      // An SVG arc as curves of a quarter turn or less.
      function arcTo(x1, y1, rx, ry, deg, large, sweep, x2, y2) {
        rx = Math.abs(rx); ry = Math.abs(ry); if (!rx || !ry || (x1 === x2 && y1 === y2)) return [[x1, y1, x2, y2, x2, y2]];
        const f = deg * Math.PI / 180, c = Math.cos(f), s = Math.sin(f), dx = (x1 - x2) / 2, dy = (y1 - y2) / 2, px = c * dx + s * dy, py = -s * dx + c * dy;
        const grow = Math.sqrt(px * px / (rx * rx) + py * py / (ry * ry)); if (grow > 1) { rx *= grow; ry *= grow; }
        const den = rx * rx * py * py + ry * ry * px * px, k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (rx * rx * ry * ry - den) / den));
        const qx = k * rx * py / ry, qy = -k * ry * px / rx, cx = c * qx - s * qy + (x1 + x2) / 2, cy = s * qx + c * qy + (y1 + y2) / 2;
        const t1 = Math.atan2((py - qy) / ry, (px - qx) / rx); let d = Math.atan2((-py - qy) / ry, (-px - qx) / rx) - t1;
        if (sweep && d < 0) d += 2 * Math.PI; if (!sweep && d > 0) d -= 2 * Math.PI;
        const n = Math.max(1, Math.ceil(Math.abs(d) / (Math.PI / 2) - 1e-9)), st = d / n, h = 4 / 3 * Math.tan(st / 4), out = [];
        const at = (u, v) => [cx + c * rx * u - s * ry * v, cy + s * rx * u + c * ry * v];
        for (let i = 0; i < n; i++) { const a = t1 + i * st, b = a + st;
          out.push([...at(Math.cos(a) - h * Math.sin(a), Math.sin(a) + h * Math.cos(a)), ...at(Math.cos(b) + h * Math.sin(b), Math.sin(b) - h * Math.cos(b)), ...at(Math.cos(b), Math.sin(b))]); }
        out[n - 1][4] = x2; out[n - 1][5] = y2; return out;
      }
