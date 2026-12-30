
  // ═══════════════════════════════════════════════════════════════════════════
  //   Boolean engine: union / subtract / intersect on THREE meshes.
  //
  //   Two solvers behind one interface:
  //    • Manifold (js/vendor/manifold, WebAssembly) — fast, and its result is
  //      always watertight. Used whenever both inputs are closed solids.
  //    • A BSP solver (Evan Wallace csg.js algorithm, adapted) — much slower,
  //      but it accepts meshes with holes or stray faces, e.g. a rough scan.
  //      Also used if WebAssembly can't load (such as opening index.html from
  //      disk instead of through a web server).
  //   Both are local files; nothing here needs a connection.
  // ═══════════════════════════════════════════════════════════════════════════
  (function(){
    const EPS = 1e-5;

    class Vec {
      constructor(x,y,z){ this.x=x; this.y=y; this.z=z; }
      clone(){ return new Vec(this.x,this.y,this.z); }
      negated(){ return new Vec(-this.x,-this.y,-this.z); }
      plus(a){ return new Vec(this.x+a.x,this.y+a.y,this.z+a.z); }
      minus(a){ return new Vec(this.x-a.x,this.y-a.y,this.z-a.z); }
      times(s){ return new Vec(this.x*s,this.y*s,this.z*s); }
      dot(a){ return this.x*a.x+this.y*a.y+this.z*a.z; }
      lerp(a,t){ return this.plus(a.minus(this).times(t)); }
      length(){ return Math.sqrt(this.dot(this)); }
      unit(){ const l=this.length()||1; return this.times(1/l); }
      cross(a){ return new Vec(this.y*a.z-this.z*a.y, this.z*a.x-this.x*a.z, this.x*a.y-this.y*a.x); }
    }

    class Vertex {
      constructor(pos, normal, color, uv){ this.pos=pos; this.normal=normal; this.color=color||new Vec(1,1,1); this.uv=uv||{x:0,y:0}; }
      clone(){ return new Vertex(this.pos.clone(), this.normal.clone(), this.color.clone(), {x:this.uv.x,y:this.uv.y}); }
      flip(){ this.normal = this.normal.negated(); }
      interpolate(other, t){
        return new Vertex(
          this.pos.lerp(other.pos,t), this.normal.lerp(other.normal,t), this.color.lerp(other.color,t),
          { x: this.uv.x + (other.uv.x - this.uv.x) * t, y: this.uv.y + (other.uv.y - this.uv.y) * t }
        );
      }
    }

    class Plane {
      constructor(normal, w){ this.normal=normal; this.w=w; }
      clone(){ return new Plane(this.normal.clone(), this.w); }
      flip(){ this.normal=this.normal.negated(); this.w=-this.w; }
      static fromPoints(a,b,c){
        const n = b.minus(a).cross(c.minus(a)).unit();
        return new Plane(n, n.dot(a));
      }
      splitPolygon(polygon, coplanarFront, coplanarBack, front, back){
        const COPLANAR=0, FRONT=1, BACK=2, SPANNING=3;
        let polygonType=0; const types=[];
        for(let i=0;i<polygon.vertices.length;i++){
          const t=this.normal.dot(polygon.vertices[i].pos)-this.w;
          const type=(t<-EPS)?BACK:(t>EPS)?FRONT:COPLANAR;
          polygonType|=type; types.push(type);
        }
        switch(polygonType){
          case COPLANAR:
            (this.normal.dot(polygon.plane.normal)>0?coplanarFront:coplanarBack).push(polygon);
            break;
          case FRONT: front.push(polygon); break;
          case BACK: back.push(polygon); break;
          case SPANNING: {
            const f=[], b=[];
            for(let i=0;i<polygon.vertices.length;i++){
              const j=(i+1)%polygon.vertices.length;
              const ti=types[i], tj=types[j];
              const vi=polygon.vertices[i], vj=polygon.vertices[j];
              if(ti!==BACK) f.push(vi);
              if(ti!==FRONT) b.push(ti!==BACK?vi.clone():vi);
              if((ti|tj)===SPANNING){
                const t=(this.w-this.normal.dot(vi.pos))/this.normal.dot(vj.pos.minus(vi.pos));
                const v=vi.interpolate(vj,t);
                f.push(v); b.push(v.clone());
              }
            }
            if(f.length>=3) front.push(new Polygon(f, polygon.shared));
            if(b.length>=3) back.push(new Polygon(b, polygon.shared));
            break;
          }
        }
      }
    }

    class Polygon {
      constructor(vertices, shared){
        this.vertices=vertices; this.shared=shared;
        this.plane=Plane.fromPoints(vertices[0].pos, vertices[1].pos, vertices[2].pos);
      }
      clone(){ return new Polygon(this.vertices.map(v=>v.clone()), this.shared); }
      flip(){ this.vertices.reverse().forEach(v=>v.flip()); this.plane.flip(); }
    }

    class Node {
      constructor(polygons){ this.plane=null; this.front=null; this.back=null; this.polygons=[]; if(polygons) this.build(polygons); }
      clone(){
        // iterative clone to avoid deep recursion on large trees
        const root = new Node();
        const stack = [[this, root]];
        while (stack.length) {
          const [src, dst] = stack.pop();
          dst.plane = src.plane && src.plane.clone();
          dst.polygons = src.polygons.map(p=>p.clone());
          if (src.front){ dst.front = new Node(); stack.push([src.front, dst.front]); }
          if (src.back){ dst.back = new Node(); stack.push([src.back, dst.back]); }
        }
        return root;
      }
      invert(){
        // iterative: walk every node, flip its polygons/plane and swap children
        const stack=[this];
        while(stack.length){
          const n=stack.pop();
          for(const p of n.polygons) p.flip();
          if(n.plane) n.plane.flip();
          const t=n.front; n.front=n.back; n.back=t;
          if(n.front) stack.push(n.front);
          if(n.back) stack.push(n.back);
        }
      }
      // Clip `polygons` against this whole subtree, iteratively. Each frame carries
      // its input polygons and an output array; a plane splits them into front/back,
      // which are handed to child frames whose results are written back into the
      // parent's output array once computed (post-order via a two-pass stack).
      clipPolygons(polygons){
        const rootOut=[];
        // frame: {node, polys, out, phase}
        const stack=[{node:this, polys:polygons, out:rootOut, phase:0}];
        while(stack.length){
          const f=stack[stack.length-1];
          if(f.phase===0){
            if(!f.node.plane){ for(const p of f.polys) f.out.push(p); stack.pop(); continue; }
            const front=[], back=[];
            for(const p of f.polys) f.node.plane.splitPolygon(p, front, back, front, back);
            f.frontOut=[]; f.backOut=[];
            f.phase=1;
            if(f.node.back){ stack.push({node:f.node.back, polys:back, out:f.backOut, phase:0}); }
            // back with no child → dropped (inside solid)
            if(f.node.front){ stack.push({node:f.node.front, polys:front, out:f.frontOut, phase:0}); }
            else { for(const p of front) f.frontOut.push(p); }
          } else {
            // children done: front results, then back results
            for(const p of f.frontOut) f.out.push(p);
            for(const p of f.backOut) f.out.push(p);
            stack.pop();
          }
        }
        return rootOut;
      }
      clipTo(node){
        const stack=[this];
        while(stack.length){
          const n=stack.pop();
          n.polygons=node.clipPolygons(n.polygons);
          if(n.front) stack.push(n.front);
          if(n.back) stack.push(n.back);
        }
      }
      allPolygons(){
        const res=[]; const stack=[this];
        while(stack.length){
          const n=stack.pop();
          for(const p of n.polygons) res.push(p);
          if(n.front) stack.push(n.front);
          if(n.back) stack.push(n.back);
        }
        return res;
      }
      build(polygons){
        // iterative build: each task adds polygons to a node, splitting into
        // front/back child tasks rather than recursing on the JS call stack.
        const stack=[[this, polygons]];
        while(stack.length){
          const [node, polys]=stack.pop();
          if(!polys.length) continue;
          if(!node.plane) node.plane=polys[0].plane.clone();
          const front=[], back=[];
          for(const p of polys) node.plane.splitPolygon(p, node.polygons, node.polygons, front, back);
          if(front.length){ if(!node.front) node.front=new Node(); stack.push([node.front, front]); }
          if(back.length){ if(!node.back) node.back=new Node(); stack.push([node.back, back]); }
        }
      }
    }


    // ── Fast solver ─────────────────────────────────────────────────────
    let manifold = null;
    const ready = import('./vendor/manifold/manifold.js')
      .then(m => m.default())
      .then(m => { m.setup(); manifold = m; return true; })
      .catch(e => { console.warn('Fast boolean solver unavailable; using the built-in one.', e); return false; });

    const STRIDE = 8;          // x y z  r g b  u v
    const WELD = 1e-4;         // mm: corners closer than this are the same point

    // soup -> Manifold, or null if it isn't a closed, outward-facing solid.
    function toManifold(soup) {
      const n = soup.P.length / 3;
      if (!n) return null;
      const props = new Float32Array(n * STRIDE), tris = new Uint32Array(n);
      for (let i = 0; i < n; i++) {
        const o = i * STRIDE, p = i * 3;
        props[o] = soup.P[p]; props[o + 1] = soup.P[p + 1]; props[o + 2] = soup.P[p + 2];
        props[o + 3] = soup.C[p]; props[o + 4] = soup.C[p + 1]; props[o + 5] = soup.C[p + 2];
        props[o + 6] = soup.U[i * 2]; props[o + 7] = soup.U[i * 2 + 1];
        tris[i] = i;
      }
      let solid = null;
      try {
        const mesh = new manifold.Mesh({ numProp: STRIDE, vertProperties: props, triVerts: tris });
        solid = new manifold.Manifold(mesh.merge(WELD));
        if (solid.volume() > 0) return solid;
      } catch (e) { /* open or self-inconsistent mesh: the BSP solver takes it */ }
      if (solid) solid.delete();
      return null;
    }
    function fromManifold(solid) {
      const m = solid.getMesh(), n = m.triVerts.length, np = m.numProp, v = m.vertProperties;
      const P = new Float32Array(n * 3), C = new Float32Array(n * 3), U = new Float32Array(n * 2);
      for (let i = 0; i < n; i++) {
        const o = m.triVerts[i] * np;
        for (let k = 0; k < 3; k++) { P[i * 3 + k] = v[o + k]; C[i * 3 + k] = np > 5 ? v[o + 3 + k] : 1; }
        if (np > 7) { U[i * 2] = v[o + 6]; U[i * 2 + 1] = v[o + 7]; }
      }
      return { P, C, U, clean: true };
    }
    // Returns a triangle soup, or null when the BSP solver has to do it.
    function fastOp(op, a, b) {
      if (!manifold) return null;
      let A = null, B = null, R = null;
      try {
        A = toManifold(a.soup()); if (!A) return null;
        B = toManifold(b.soup()); if (!B) return null;
        R = A[op](B);
        return R.status() === 'NoError' ? fromManifold(R) : null;
      } catch (e) { console.warn('Fast boolean failed; using the built-in solver.', e); return null; }
      finally { [A, B, R].forEach(m => { if (m) m.delete(); }); }   // wasm memory isn't garbage-collected
    }

    // A solid, held as a triangle soup and/or as BSP polygons. Either form is
    // made from the other the first time it is asked for.
    class CSG {
      constructor(){ this._polys = []; this._soup = null; }
      static fromPolygons(polygons){ const c = new CSG(); c._polys = polygons; return c; }
      static fromSoup(soup){ const c = new CSG(); c._polys = null; c._soup = soup; return c; }
      // Several solids that don't touch, treated as one.
      static combine(list){
        const soups = list.map(c => c.soup());
        const join = (k) => {
          const out = new Float32Array(soups.reduce((n, s) => n + s[k].length, 0));
          let o = 0; soups.forEach(s => { out.set(s[k], o); o += s[k].length; });
          return out;
        };
        return CSG.fromSoup({ P: join('P'), C: join('C'), U: join('U'), clean: soups.every(s => s.clean) });
      }
      get polygons(){
        if (!this._polys) {
          const { P, C, U } = this._soup, out = [];
          for (let i = 0; i < P.length / 9; i++) {
            const p = [0, 1, 2].map(k => { const o = (i * 3 + k) * 3; return new Vec(P[o], P[o + 1], P[o + 2]); });
            const cr = p[1].minus(p[0]).cross(p[2].minus(p[0]));
            if (cr.dot(cr) < 1e-16) continue;      // no area, so no usable plane
            const n = cr.unit();
            out.push(new Polygon(p.map((q, k) => {
              const o = i * 3 + k;
              return new Vertex(q, n.clone(), new Vec(C[o * 3], C[o * 3 + 1], C[o * 3 + 2]), { x: U[o * 2], y: U[o * 2 + 1] });
            })));
          }
          this._polys = out;
        }
        return this._polys;
      }
      soup(){
        if (!this._soup) {
          const P = [], C = [], U = [];
          for (const poly of this._polys) {
            const vs = poly.vertices;
            for (let i = 2; i < vs.length; i++) {
              const tri = [vs[0], vs[i - 1], vs[i]];
              // Slivers are a normal by-product of BSP splitting, and a common
              // cause of slicers reporting "non-manifold edges".
              if (tri[1].pos.minus(tri[0].pos).cross(tri[2].pos.minus(tri[0].pos)).length() < 1e-8) continue;
              for (const v of tri) { P.push(v.pos.x, v.pos.y, v.pos.z); C.push(v.color.x, v.color.y, v.color.z); U.push(v.uv.x, v.uv.y); }
            }
          }
          this._soup = { P, C, U, clean: false };
        }
        return this._soup;
      }
      // Is this a closed solid the fast solver will accept?
      get isFastReady(){ const m = manifold && toManifold(this.soup()); if (m) m.delete(); return !!m; }
      get triangleCount(){ return this.soup().P.length / 9; }
      volume(){
        const { P } = this.soup(); let v = 0;
        for (let i = 0; i < P.length; i += 9) {
          v += P[i] * (P[i+4] * P[i+8] - P[i+5] * P[i+7]) + P[i+1] * (P[i+5] * P[i+6] - P[i+3] * P[i+8]) + P[i+2] * (P[i+3] * P[i+7] - P[i+4] * P[i+6]);
        }
        return Math.abs(v / 6);
      }

      // Cut with a flat plane: { front, back }, both closed. front is the side the
      // normal points to. Returns null if this isn't a closed solid (or the fast
      // solver isn't loaded). `color` paints the new faces.
      split(normal, point, color){
        if (!manifold) return null;
        const A = toManifold(this.soup()); if (!A) return null;
        let B = null, F = null, K = null;
        try {
          // a slab with one face on the plane, comfortably bigger than the solid
          const P = this.soup().P; let r = 1;
          for (let i = 0; i < P.length; i += 3) r = Math.max(r, Math.hypot(P[i] - point.x, P[i + 1] - point.y, P[i + 2] - point.z));
          r = r * 2 + 1;
          const u = new THREE.Vector3(Math.abs(normal.x) > 0.9 ? 0 : 1, Math.abs(normal.x) > 0.9 ? 1 : 0, 0);
          u.addScaledVector(normal, -u.dot(normal)).normalize();
          const v = new THREE.Vector3().crossVectors(normal, u);
          const at = (i) => point.clone().addScaledVector(u, i & 1 ? r : -r).addScaledVector(v, i & 2 ? r : -r).addScaledVector(normal, i & 4 ? r : 0);
          const S = { P: [], C: [], U: [] }, c = color || { r: 1, g: 1, b: 1 };
          [[0,2,1],[1,2,3],[4,5,6],[5,7,6],[0,1,4],[1,5,4],[2,6,3],[3,6,7],[0,4,2],[2,4,6],[1,3,5],[3,7,5]].forEach(t => t.forEach(i => {
            const p = at(i), t2 = CSG._triplanarUV(p, normal);
            S.P.push(p.x, p.y, p.z); S.C.push(c.r, c.g, c.b); S.U.push(t2.x, t2.y);
          }));
          B = toManifold(S); if (!B) return null;
          F = A.intersect(B); K = A.subtract(B);
          if (F.status() !== 'NoError' || K.status() !== 'NoError') return null;
          return { front: CSG.fromSoup(fromManifold(F)), back: CSG.fromSoup(fromManifold(K)) };
        } catch (e) { console.warn('Fast cut failed; using the built-in one.', e); return null; }
        finally { [A, B, F, K].forEach(m => { if (m) m.delete(); }); }
      }

      union(csg){ return this._op('add', csg); }
      subtract(csg){ return this._op('subtract', csg); }
      intersect(csg){ return this._op('intersect', csg); }
      _op(op, csg){
        const fast = fastOp(op, this, csg);
        return fast ? CSG.fromSoup(fast) : this._bsp(op, csg);
      }
      _bsp(op, csg){
        const tree = (c) => new Node(c.polygons.map(p => p.clone()));
        const a = tree(this), b = tree(csg);
        if (op === 'intersect') { a.invert(); b.clipTo(a); b.invert(); a.clipTo(b); b.clipTo(a); }
        else {
          if (op === 'subtract') a.invert();
          a.clipTo(b); b.clipTo(a); b.invert(); b.clipTo(a); b.invert();
        }
        // The two clipped surfaces together ARE the result. (Textbook csg.js
        // inserts b into a's tree here, which only cuts it up further.)
        const out = a.allPolygons().concat(b.allPolygons());
        if (op !== 'add') out.forEach(p => p.flip());
        return CSG.fromPolygons(out);
      }

      // ── THREE.js bridges ────────────────────────────────────────────
      // Triplanar UV fallback for geometry that has no real UVs (or lost them to a
      // previous boolean/sculpt step): project each vertex onto whichever axis
      // plane its normal faces most directly, scaled down into a sane repeat
      // range. Not a "correct" unwrap, but it guarantees every exported mesh
      // carries *some* valid UV set, which is what Procreate (and other OBJ
      // importers that reject UV-less models) require.
      static _triplanarUV(p, n){
        const ax=Math.abs(n.x), ay=Math.abs(n.y), az=Math.abs(n.z);
        const s = 0.01; // world units (mm) -> UV space
        if(ax>=ay && ax>=az) return { x: p.y*s, y: p.z*s };
        if(ay>=ax && ay>=az) return { x: p.x*s, y: p.z*s };
        return { x: p.x*s, y: p.y*s };
      }

      static fromMesh(mesh){
        mesh.updateMatrixWorld(true);
        const geom = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
        const pos = geom.attributes.position, nrm = geom.attributes.normal;
        const col = geom.attributes.color, uv = geom.attributes.uv;
        const m = mesh.matrixWorld, nm = new THREE.Matrix3().getNormalMatrix(m);
        // Unpainted meshes carry their material's own colour through the boolean
        // instead of losing it to whichever object donates the result's material.
        const mc = !Array.isArray(mesh.material) && mesh.material && mesh.material.color;
        const base = mc ? [mc.r, mc.g, mc.b] : [1, 1, 1];
        // A mirrored transform turns the triangles inside out; put them back.
        const order = m.determinant() < 0 ? [0, 2, 1] : [0, 1, 2];
        const P = new Float32Array(pos.count * 3), C = new Float32Array(pos.count * 3), U = new Float32Array(pos.count * 2);
        const v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()], n = new THREE.Vector3(0, 0, 1);
        let k = 0;
        for (let i = 0; i + 2 < pos.count; i += 3) {
          for (let j = 0; j < 3; j++) v[j].fromBufferAttribute(pos, i + order[j]).applyMatrix4(m);
          for (let j = 0; j < 3; j++, k++) {
            const idx = i + order[j], q = v[j];
            P[k * 3] = q.x; P[k * 3 + 1] = q.y; P[k * 3 + 2] = q.z;
            C[k * 3] = col ? col.getX(idx) : base[0]; C[k * 3 + 1] = col ? col.getY(idx) : base[1]; C[k * 3 + 2] = col ? col.getZ(idx) : base[2];
            let t;
            if (uv) t = { x: uv.getX(idx), y: uv.getY(idx) };
            else { if (nrm) n.fromBufferAttribute(nrm, idx).applyMatrix3(nm).normalize(); t = CSG._triplanarUV(q, n); }
            U[k * 2] = t.x; U[k * 2 + 1] = t.y;
          }
        }
        return CSG.fromSoup({ P, C, U, clean: false });
      }


      // Close T-junctions left by BSP splitting. Where one side of a seam was
      // cut into short pieces and the other side wasn't, the long edge and the
      // short ones only meet at their ends — the surface has hairline cracks
      // (visible as sparkles on flat faces) and slicers report non-manifold
      // edges. Each long edge gets the missing vertices inserted and its
      // triangle re-fanned, so both sides share exactly the same edge chain.
      static _fixTJunctions(P, C, U) {
        const triN = P.length / 9;
        if (!triN) return { P, C, U, fixed: 0 };
        // Weld to 0.1 µm, looking in neighbouring cells too so two copies of
        // the same point that straddle a rounding boundary still merge.
        const Q = 1e4;
        const vid = new Map(), vx = [];
        const idOf = (x, y, z) => {
          const ix = Math.round(x * Q), iy = Math.round(y * Q), iz = Math.round(z * Q);
          let id = vid.get(ix + ',' + iy + ',' + iz);
          if (id !== undefined) return id;
          for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
            if (!a && !b && !c) continue;
            const j = vid.get((ix + a) + ',' + (iy + b) + ',' + (iz + c));
            if (j !== undefined && Math.abs(vx[j * 3] - x) < 1.5 / Q && Math.abs(vx[j * 3 + 1] - y) < 1.5 / Q && Math.abs(vx[j * 3 + 2] - z) < 1.5 / Q) {
              vid.set(ix + ',' + iy + ',' + iz, j); return j;
            }
          }
          id = vx.length / 3; vid.set(ix + ',' + iy + ',' + iz, id); vx.push(x, y, z);
          return id;
        };
        const T = new Int32Array(triN * 3);
        for (let i = 0; i < triN * 3; i++) T[i] = idOf(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
        const SH = 4194304;
        const ek = (a, b) => a < b ? a * SH + b : b * SH + a;
        const cnt = new Map();
        for (let t = 0; t < triN; t++) for (let e = 0; e < 3; e++) {
          const k = ek(T[t * 3 + e], T[t * 3 + (e + 1) % 3]);
          cnt.set(k, (cnt.get(k) || 0) + 1);
        }
        // Bucket every once-used edge by the infinite line it lies on, under two
        // staggered quantisation grids so near-boundary values still meet.
        const buckets = new Map();
        const open = [];
        cnt.forEach((n, k) => {
          if (n !== 1) return;
          const a = Math.floor(k / SH), b = k - a * SH;
          let dx = vx[b * 3] - vx[a * 3], dy = vx[b * 3 + 1] - vx[a * 3 + 1], dz = vx[b * 3 + 2] - vx[a * 3 + 2];
          const L = Math.hypot(dx, dy, dz); if (L < 1e-9) return;
          dx /= L; dy /= L; dz /= L;
          if (dx < -1e-6 || (Math.abs(dx) <= 1e-6 && (dy < -1e-6 || (Math.abs(dy) <= 1e-6 && dz < 0)))) { dx = -dx; dy = -dy; dz = -dz; }
          const t0 = vx[a * 3] * dx + vx[a * 3 + 1] * dy + vx[a * 3 + 2] * dz;
          const ox = vx[a * 3] - dx * t0, oy = vx[a * 3 + 1] - dy * t0, oz = vx[a * 3 + 2] - dz * t0;
          const rec = { a, b, dx, dy, dz };
          open.push(rec);
          for (const sh of [0, 0.5]) {
            const key = sh + '|' + Math.round(dx * 400 + sh) + ',' + Math.round(dy * 400 + sh) + ',' + Math.round(dz * 400 + sh) + '|' +
                        Math.round(ox * 40 + sh) + ',' + Math.round(oy * 40 + sh) + ',' + Math.round(oz * 40 + sh);
            let arr = buckets.get(key); if (!arr) { arr = []; buckets.set(key, arr); }
            arr.push(rec);
            (rec.keys || (rec.keys = [])).push(key);
          }
        });

        // For each open edge, the vertices of collinear open edges that fall
        // strictly inside it are the missing split points.
        const splits = new Map();   // edge key -> [vertex ids]
        let fixed = 0;
        for (const r of open) {
          const ax = vx[r.a * 3], ay = vx[r.a * 3 + 1], az = vx[r.a * 3 + 2];
          const ex = vx[r.b * 3] - ax, ey = vx[r.b * 3 + 1] - ay, ez = vx[r.b * 3 + 2] - az;
          const L2 = ex * ex + ey * ey + ez * ez;
          const tol = Math.max(1e-4, Math.sqrt(L2) * 1e-5);
          const got = new Set();
          for (const key of r.keys) for (const o of buckets.get(key)) {
            if (o === r) continue;
            for (const v of [o.a, o.b]) {
              if (v === r.a || v === r.b || got.has(v)) continue;
              const px = vx[v * 3] - ax, py = vx[v * 3 + 1] - ay, pz = vx[v * 3 + 2] - az;
              const s = (px * ex + py * ey + pz * ez) / L2;
              if (s <= 1e-6 || s >= 1 - 1e-6) continue;
              const qx = px - ex * s, qy = py - ey * s, qz = pz - ez * s;
              if (qx * qx + qy * qy + qz * qz > tol * tol) continue;
              got.add(v);
            }
          }
          if (got.size) { splits.set(ek(r.a, r.b), [...got]); fixed += got.size; }
        }

        const nP = [], nC = [], nU = [];
        const push = (p, c, u) => { nP.push(p[0], p[1], p[2]); nC.push(c[0], c[1], c[2]); nU.push(u[0], u[1]); };
        for (let t = 0; t < triN; t++) {
          const ids = [T[t * 3], T[t * 3 + 1], T[t * 3 + 2]];
          if (ids[0] === ids[1] || ids[1] === ids[2] || ids[0] === ids[2]) continue;   // collapsed by the weld
          const ins = [0, 1, 2].map(e => splits.get(ek(ids[e], ids[(e + 1) % 3])) || null);
          const vi = (i) => T[t * 3 + i];
          const corner = (i) => ({ p: [vx[vi(i) * 3], vx[vi(i) * 3 + 1], vx[vi(i) * 3 + 2]],
                                   c: [C[(t * 3 + i) * 3], C[(t * 3 + i) * 3 + 1], C[(t * 3 + i) * 3 + 2]],
                                   u: [U[(t * 3 + i) * 2], U[(t * 3 + i) * 2 + 1]] });
          const K = [corner(0), corner(1), corner(2)];
          if (!ins[0] && !ins[1] && !ins[2]) { K.forEach(k => push(k.p, k.c, k.u)); continue; }
          // Build the boundary loop with the new points in order along each edge.
          const loop = [];
          const lerp = (A, B, s) => A.map((v, i) => v + (B[i] - v) * s);
          for (let e = 0; e < 3; e++) {
            const A = K[e], B = K[(e + 1) % 3];
            loop.push(Object.assign({ corner: e }, A));
            if (!ins[e]) continue;
            const ex = B.p[0] - A.p[0], ey = B.p[1] - A.p[1], ez = B.p[2] - A.p[2];
            const L2 = ex * ex + ey * ey + ez * ez;
            ins[e].map(v => {
              const p = [vx[v * 3], vx[v * 3 + 1], vx[v * 3 + 2]];
              return { s: ((p[0] - A.p[0]) * ex + (p[1] - A.p[1]) * ey + (p[2] - A.p[2]) * ez) / L2, p };
            }).sort((m, n) => m.s - n.s).forEach(q => loop.push({ p: q.p, c: lerp(A.c, B.c, q.s), u: lerp(A.u, B.u, q.s) }));
          }
          // Fan from a corner whose two edges weren't split (no slivers), else
          // from a new centre point.
          let origin = -1;
          for (let e = 0; e < 3; e++) if (!ins[e] && !ins[(e + 2) % 3]) { origin = e; break; }
          if (origin >= 0) {
            const oi = loop.findIndex(l => l.corner === origin);
            const O = loop[oi];
            for (let j = 1; j < loop.length - 1; j++) {
              const A = loop[(oi + j) % loop.length], B = loop[(oi + j + 1) % loop.length];
              push(O.p, O.c, O.u); push(A.p, A.c, A.u); push(B.p, B.c, B.u);
            }
          } else {
            const avg = (key) => K[0][key].map((v, i) => (v + K[1][key][i] + K[2][key][i]) / 3);
            const G = { p: avg('p'), c: avg('c'), u: avg('u') };
            for (let j = 0; j < loop.length; j++) {
              const A = loop[j], B = loop[(j + 1) % loop.length];
              push(G.p, G.c, G.u); push(A.p, A.c, A.u); push(B.p, B.c, B.u);
            }
          }
        }
        return { P: nP, C: nC, U: nU, fixed };
      }

      // Fewer triangles for the same shape, to within tol. Returns the geometry
      // untouched if it isn't a closed solid or the fast solver isn't loaded.
      static simplify(geometry, tol){
        const P = geometry.attributes.position.array, n = P.length / 3;
        const A = manifold && toManifold({ P, C: new Float32Array(n * 3).fill(1), U: new Float32Array(n * 2) }); if (!A) return geometry;
        let B = null;
        try {
          B = A.simplify(tol);
          const s = fromManifold(B); if (!s.P.length) return geometry;
          const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(s.P, 3)); return g;
        } catch (e) { return geometry; } finally { A.delete(); if (B) B.delete(); }
      }

      // Returns a world-space BufferGeometry (caller recenters into a mesh).
      static toGeometry(csg){
        const soup = csg.soup();
        const g=new THREE.BufferGeometry();
        let P = soup.P, Cc = soup.C, Uu = soup.U;
        if (!soup.clean) try {
          // A second pass catches the rare chain where an inserted point
          // itself lands on another long edge.
          for (let pass = 0; pass < 3; pass++) {
            const r = CSG._fixTJunctions(P, Cc, Uu);
            P = r.P; Cc = r.C; Uu = r.U;
            if (!r.fixed) break;
          }
        } catch (e) { console.warn('T-junction repair skipped', e); }
        g.setAttribute('position', new THREE.Float32BufferAttribute(P,3));
        g.setAttribute('color', new THREE.Float32BufferAttribute(Cc,3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(Uu,2));
        g.computeVertexNormals();   // flat per-face normals (non-indexed)
        return g;
      }
    }

    CSG.ready = ready;                       // resolves once the fast solver has loaded (or failed)
    CSG.isFast = () => !!manifold;
    // The same four operations on flat outlines, for the 2D side. Each part is a list
    // of closed outlines, back to front. Returns outlines, or null without the solver.
    CSG.flat = (how, parts) => {
      if (!manifold) return null;
      const X = manifold.CrossSection, all = parts.map(p => new X(p, 'NonZero'));
      let r = all[0];
      const step = (n) => { all.push(n); r = n; };
      for (let i = 1; i < parts.length; i++) {
        const b = all[i];
        if (how === 'unite') step(r.add(b));
        else if (how === 'subtract') step(r.subtract(b));
        else if (how === 'intersect') step(r.intersect(b));
        else { const u = r.add(b), n = r.intersect(b); all.push(u, n); step(u.subtract(n)); }
      }
      step(r.simplify(0.03));
      const out = r.toPolygons().map(c => c.map(p => [p[0], p[1]]));
      new Set(all).forEach(x => x.delete());
      return out;
    };
    window.CSGEngine = CSG;
    window.CSGEngine.triplanarUV = CSG._triplanarUV;
  })();
  