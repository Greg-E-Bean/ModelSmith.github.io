      // ── Lines with real thickness ───────────────────────────────────────────
      // Browsers draw ordinary WebGL lines one pixel wide whatever width is asked
      // for, which is why sketches and picked edges were so hard to see. This
      // draws each segment as a flat strip a set number of pixels wide.
      const _fatVert = `
        uniform vec2 res; uniform float width; uniform float pull;
        attribute vec3 iA; attribute vec3 iB;
        void main() {
          vec4 a = modelViewMatrix * vec4(iA, 1.0), b = modelViewMatrix * vec4(iB, 1.0);
          float n = -0.01;                                   // keep both ends in front of the camera
          if (a.z > n && b.z > n) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
          if (a.z > n) a = mix(a, b, (a.z - n) / (a.z - b.z)); else if (b.z > n) b = mix(b, a, (b.z - n) / (b.z - a.z));
          vec4 ca = projectionMatrix * a, cb = projectionMatrix * b;
          vec2 pa = ca.xy / ca.w * res, pb = cb.xy / cb.w * res;
          vec2 d = pb - pa; float l = length(d); d = l > 0.001 ? d / l : vec2(1.0, 0.0);
          vec4 c = position.x < 0.5 ? ca : cb;
          vec2 off = (vec2(-d.y, d.x) * position.y + d * (position.x < 0.5 ? -0.35 : 0.35)) * width;
          c.xy += off / res * c.w;
          // Sit a hair nearer the camera than the surface. Measured as a share of the
          // distance, so edges round the back never show through at the corners.
          vec4 v = position.x < 0.5 ? a : b; v.xyz *= 1.0 - pull; v = projectionMatrix * v;
          c.z = v.z / v.w * c.w;
          gl_Position = c;
        }`;
      const _fatFrag = 'uniform vec3 color; uniform float opacity; void main() { gl_FragColor = vec4(color, opacity); }';
      // positions: flat list, two points per segment. Options: color, width (px),
      // opacity, onTop (ignore what's in front), order.
      function fatLines(positions, o) {
        const g = new THREE.InstancedBufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3));
        g.setIndex([0, 1, 2, 0, 2, 3]);
        const buf = new THREE.InstancedInterleavedBuffer(positions instanceof Float32Array ? positions : new Float32Array(positions), 6, 1);
        g.setAttribute('iA', new THREE.InterleavedBufferAttribute(buf, 3, 0));
        g.setAttribute('iB', new THREE.InterleavedBufferAttribute(buf, 3, 3));
        g.instanceCount = buf.count;
        const mat = new THREE.ShaderMaterial({
          uniforms: { res: { value: new THREE.Vector2(1, 1) }, width: { value: 1 }, pull: { value: o.onTop ? 0 : 0.0008 }, color: { value: new THREE.Color(o.color) }, opacity: { value: o.opacity == null ? 1 : o.opacity } },
          vertexShader: _fatVert, fragmentShader: _fatFrag, transparent: true, depthTest: !o.onTop, depthWrite: false, side: THREE.DoubleSide
        });
        const mesh = new THREE.Mesh(g, mat);
        mesh.frustumCulled = false; mesh.raycast = () => {}; mesh.renderOrder = o.order || 990;
        mesh.onBeforeRender = (r) => { r.getDrawingBufferSize(mat.uniforms.res.value); mat.uniforms.width.value = o.width * r.getPixelRatio(); };
        return mesh;
      }
      function emptyGroup(group) {
        while (group.children.length) {
          const c = group.children[0]; group.remove(c);
          c.traverse(x => { if (x.geometry) x.geometry.dispose(); if (x.userData.ownMaterial || (x.material && x.material.isShaderMaterial)) x.material.dispose(); });
        }
      }
      // Finger or mouse? Touch needs a bigger target.
      const pickPx = (mousePx, touchPx) => (window.matchMedia && matchMedia('(pointer: coarse)').matches) ? touchPx : mousePx;

      // Shade curved surfaces smoothly while keeping real edges crisp: corners of
      // neighbouring triangles share a direction only when they nearly face the
      // same way. Shapes stay exactly the same; only the lighting changes.
      function creaseNormals(geo, deg) {
        const pos = geo.attributes.position; if (!pos || geo.index || pos.count < 9) return;
        const p = pos.array, n = pos.count, cosC = Math.cos(deg * Math.PI / 180);
        const fn = new Float32Array(n), ids = new Int32Array(n), map = new Map();
        const unit = new Float32Array(n);
        for (let i = 0; i < n; i += 3) {
          const o = i * 3, ax = p[o+3]-p[o], ay = p[o+4]-p[o+1], az = p[o+5]-p[o+2], bx = p[o+6]-p[o], by = p[o+7]-p[o+1], bz = p[o+8]-p[o+2];
          const x = ay*bz-az*by, y = az*bx-ax*bz, z = ax*by-ay*bx, l = Math.hypot(x, y, z) || 1;
          fn[i] = x; fn[i+1] = y; fn[i+2] = z; unit[i] = x/l; unit[i+1] = y/l; unit[i+2] = z/l;
        }
        const corners = [];
        for (let i = 0; i < n; i++) {
          const k = Math.round(p[i*3]*1e4) + ',' + Math.round(p[i*3+1]*1e4) + ',' + Math.round(p[i*3+2]*1e4);
          let id = map.get(k); if (id === undefined) { id = corners.length; map.set(k, id); corners.push([]); }
          ids[i] = id; corners[id].push(i - i % 3);
        }
        const out = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) {
          const f = i - i % 3, ux = unit[f], uy = unit[f+1], uz = unit[f+2]; let x = 0, y = 0, z = 0;
          const near = corners[ids[i]];
          if (near.length > 200) { x = ux; y = uy; z = uz; }
          else for (const g of near) if (ux*unit[g] + uy*unit[g+1] + uz*unit[g+2] > cosC) { x += fn[g]; y += fn[g+1]; z += fn[g+2]; }
          const l = Math.hypot(x, y, z);
          if (l > 1e-20) { out[i*3] = x/l; out[i*3+1] = y/l; out[i*3+2] = z/l; } else { out[i*3] = ux; out[i*3+1] = uy; out[i*3+2] = uz; }
        }
        geo.setAttribute('normal', new THREE.BufferAttribute(out, 3));
      }
