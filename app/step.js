/* VisuCNC — comparaison du programme CNC avec le dessin (STEP).
   1) Lit les faces planes et cylindriques du STEP.  2) Pose la pièce comme sur la machine.
   3) Compare la hauteur de matière point par point, puis les trous un par un.
   Non comparés : formes libres et rainures de chant. */
(function (root) {
  'use strict';
  const CNC = root.CNC;
  const F = v => (Math.round(v * 100) / 100).toString().replace('.', ',');
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = a => {
    const l = Math.hypot(...a) || 1;
    return a.map(v => v / l);
  };

  /* ---------- Lecture du STEP ---------- */
  CNC.readStep = function (text) {
    if (!/ISO-10303-21/.test(text.slice(0, 400))) throw new Error("ce n'est pas un fichier STEP");
    const E = new Map(),
      re = /#(\d+)\s*=\s*((?:'(?:[^']|'')*'|[^';])*);/g;
    let m;
    while ((m = re.exec(text))) {
      const b = m[2].trim(),
        k = b.match(/^([A-Z_0-9]+)\s*\(([\s\S]*)\)$/);
      E.set(+m[1], k ? [k[1], k[2]] : ['', b]);
    }
    const scale = /CONVERSION_BASED_UNIT\s*\(\s*'INCH/i.test(text)
      ? 25.4
      : /SI_UNIT\s*\(\s*\$\s*,\s*\.METRE\.\s*\)/.test(text) &&
          !/SI_UNIT\s*\(\s*\.MILLI\.\s*,\s*\.METRE\.\s*\)/.test(text)
        ? 1000
        : 1;
    const get = i => E.get(i) || ['', ''];
    const refs = s => (s.replace(/'(?:[^']|'')*'/g, '').match(/#\d+/g) || []).map(x => +x.slice(1));
    const nums = s =>
      (
        s
          .replace(/'(?:[^']|'')*'/g, '')
          .replace(/#\d+/g, '')
          .match(/-?\d+\.?\d*(?:E[-+]?\d+)?/gi) || []
      ).map(Number);
    const pt = i => nums(get(i)[1]).map(v => v * scale);
    const dir = i => nums(get(i)[1]);
    const vert = i => pt(refs(get(i)[1])[0]);
    const place = i => {
      const r = refs(get(i)[1]),
        n = unit(r[1] ? dir(r[1]) : [0, 0, 1]);
      let x = r[2] ? dir(r[2]) : Math.abs(n[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      const d = dot(x, n);
      x = unit(x.map((v, k) => v - d * n[k]));
      return { o: pt(r[0]), n, x, y: cross(n, x) };
    };
    const curve = i => {
      const c = get(i);
      return c[0] === 'SURFACE_CURVE' || c[0] === 'SEAM_CURVE' || c[0] === 'TRIMMED_CURVE' ? curve(refs(c[1])[0]) : i;
    };
    function edge(i) {
      // arête : points du début à la fin, et arc de cercle éventuel
      const a = get(i)[1];
      const r = refs(a);
      const v1 = vert(r[0]);
      const v2 = vert(r[1]);
      const ci = curve(r[2]);
      const c = get(ci);
      const fwd = /\.T\.\s*$/.test(a.trim());
      let pts = [v1, v2],
        arc = null,
        rough = false;
      if (c[0] === 'CIRCLE' || c[0] === 'ELLIPSE') {
        const P = place(refs(c[1])[0]);
        const q = nums(c[1])
          .slice(c[0] === 'CIRCLE' ? -1 : -2)
          .map(v => v * scale);
        const ra = q[0];
        const rb = q[1] || ra;
        const ang = p => {
          const d = p.map((v, k) => v - P.o[k]);
          return Math.atan2(dot(d, P.y) / rb, dot(d, P.x) / ra);
        };
        const s = ang(v1),
          closed = Math.hypot(...v1.map((v, k) => v - v2[k])) < 1e-4;
        let d = closed ? 2 * Math.PI : ang(v2) - s;
        if (!closed) {
          while (d <= 1e-9) d += 2 * Math.PI;
          while (d > 2 * Math.PI) d -= 2 * Math.PI;
        }
        if (!fwd) d = closed ? -d : d - 2 * Math.PI;
        const n = Math.max(2, Math.ceil(Math.abs(d) / 0.13));
        pts = [];
        for (let k = 0; k <= n; k++) {
          const w = s + (d * k) / n,
            u = Math.cos(w) * ra,
            t = Math.sin(w) * rb;
          pts.push(P.o.map((v, z) => v + P.x[z] * u + P.y[z] * t));
        }
        pts[0] = v1;
        pts[n] = v2;
        if (c[0] === 'CIRCLE') arc = { d: Math.abs(d), o: P.o };
      } else if (/B_SPLINE_CURVE/.test(c[0] + c[1])) {
        const list = (c[1].match(/\(\s*(#\d+(?:\s*,\s*#\d+)+)\s*\)/) || [])[1],
          C = list ? refs(list).map(pt) : [];
        if (C.length > 1) {
          const deg = nums(c[1])[0];
          const g = [...c[1].matchAll(/\(([-\d.,\sE+]+)\)/gi)].map(x => x[1].split(',').map(Number));
          const mul = g.find((x, z) => g[z + 1] && x.every(Number.isInteger) && g[z + 1].length === x.length);
          const kn = mul && g[g.indexOf(mul) + 1];
          const U = [];
          if (mul)
            mul.forEach((q, z) => {
              for (let k = 0; k < q; k++) U.push(kn[z]);
            });
          if (U.length === C.length + deg + 1) {
            const n = Math.min(200, C.length * 6);
            pts = [];
            for (let k = 0; k <= n; k++) {
              const u = U[deg] + ((U[C.length] - U[deg]) * k) / n;
              let s = deg;
              while (s < C.length - 1 && u >= U[s + 1]) s++;
              const D = [];
              for (let j = 0; j <= deg; j++) D.push(C[j + s - deg].slice());
              for (let q = 1; q <= deg; q++)
                for (let j = deg; j >= q; j--) {
                  const w = U[j + 1 + s - q] - U[j + s - deg],
                    t = w ? (u - U[j + s - deg]) / w : 0;
                  D[j] = D[j].map((v, z) => (1 - t) * D[j - 1][z] + t * v);
                }
              pts.push(D[deg]);
            }
          } else pts = C;
          if (!fwd) pts.reverse();
          pts[0] = v1;
          pts[pts.length - 1] = v2;
        }
        rough = true;
      } else if (c[0] !== 'LINE') rough = true;
      return { pts, arc, rough };
    }
    const solids = [],
      bodies = [];
    for (const [i, e] of E) if (e[0] === 'MANIFOLD_SOLID_BREP' || e[0] === 'BREP_WITH_VOIDS') bodies.push(i);
    if (!bodies.length) for (const [i, e] of E) if (e[0] === 'SHELL_BASED_SURFACE_MODEL') bodies.push(i);
    for (const b of bodies) {
      const faces = [];
      const shells = refs(get(b)[1]).flatMap(i =>
        /SHELL$/.test(get(i)[0]) ? (get(i)[0] === 'ORIENTED_CLOSED_SHELL' ? refs(get(i)[1]) : [i]) : []
      );
      for (const sh of shells)
        for (const fi of refs(get(sh)[1])) {
          const f = get(fi);
          if (f[0] !== 'ADVANCED_FACE' && f[0] !== 'FACE_SURFACE') continue;
          const r = refs(f[1]),
            si = r.pop(),
            s = get(si),
            same = /\.T\.\s*$/.test(f[1].trim()),
            loops = [],
            arcs = [];
          for (const bi of r) {
            const lp = get(refs(get(bi)[1])[0]);
            if (lp[0] !== 'EDGE_LOOP') continue;
            const L = [];
            for (const oe of refs(lp[1])) {
              const o = get(oe);
              const ed = edge(refs(o[1]).pop());
              const p = /\.T\.\s*$/.test(o[1].trim()) ? ed.pts : ed.pts.slice().reverse();
              L.push(...p.slice(0, -1));
              if (ed.arc) arcs.push(ed.arc);
            }
            if (L.length) loops.push(L);
          }
          const face = {
            t: s[0] === 'PLANE' ? 'plane' : s[0] === 'CYLINDRICAL_SURFACE' ? 'cyl' : 'other',
            loops,
            arcs,
            same
          };
          if (face.t !== 'other') Object.assign(face, place(refs(s[1])[0]));
          if (face.t === 'cyl') face.R = nums(s[1]).pop() * scale;
          if (loops.length) faces.push(face);
        }
      if (faces.length) {
        const lo = [1e9, 1e9, 1e9],
          hi = [-1e9, -1e9, -1e9];
        faces.forEach(f =>
          f.loops.forEach(l =>
            l.forEach(p =>
              p.forEach((v, k) => {
                lo[k] = Math.min(lo[k], v);
                hi[k] = Math.max(hi[k], v);
              })
            )
          )
        );
        solids.push({ faces, lo, hi });
      }
    }
    if (!solids.length) throw new Error('aucun volume trouvé dans ce STEP');
    return solids;
  };

  /* ---------- Cartes de matière ---------- */
  const grid = (L, B, T, c) => {
    const nx = Math.max(1, Math.round(L / c)),
      ny = Math.max(1, Math.round(B / c)),
      n = nx * ny;
    return { nx, ny, cx: L / nx, cy: B / ny, L, B, T, t: new Float32Array(n), b: new Float32Array(n) };
  };
  function simulate(build, L, B, T, c) {
    const G = grid(L, B, T, c),
      { nx, ny, cx, cy } = G;
    G.t.fill(T);
    G.v = new Uint8Array(nx * ny);
    const put = (i, z, under) => {
      if (under) {
        if (z > G.b[i]) G.b[i] = z;
      } else if (z < G.t[i]) G.t[i] = z;
    };
    const slope = (P, w) => {
      const n = cross(
        P[1].map((v, i) => v - P[0][i]),
        P[2].map((v, i) => v - P[0][i])
      );
      if (Math.abs(n[2]) < 1e-6) return;
      for (let j = 0; j < ny; j++) {
        const y = (j + 0.5) * cy;
        for (const [x0, x1] of spans([P], y))
          for (let i = Math.max(0, Math.ceil(x0 / cx - 0.5)); i <= Math.min(nx - 1, Math.floor(x1 / cx - 0.5)); i++)
            w(j * nx + i, P[0][2] - (n[0] * ((i + 0.5) * cx - P[0][0]) + n[1] * (y - P[0][1])) / n[2]);
      }
    };
    const poly = (P, z, under) => {
      for (let j = 0; j < ny; j++)
        for (const [x0, x1] of spans([P], (j + 0.5) * cy))
          for (let i = Math.max(0, Math.ceil(x0 / cx - 0.5)); i <= Math.min(nx - 1, Math.floor(x1 / cx - 0.5)); i++)
            put(j * nx + i, z, under);
    };
    for (const m of build.moves) {
      const under = m.face === 'bottom';
      if (m.skip) continue;
      if (m.k === 'bevel') {
        for (const P of CNC.bevel(m, 1))
          slope(P, (i, z) => {
            put(i, z, false);
            G.v[i] = 1;
          });
        continue;
      }
      if (m.k === 'line') {
        const [ax, ay, az] = m.a;
        const dx = m.b[0] - ax;
        const dy = m.b[1] - ay;
        const dz = m.b[2] - az;
        const q = dx * dx + dy * dy;
        const r = m.r;
        const end = under ? Math.max(az, m.b[2]) : Math.min(az, m.b[2]);
        const j0 = Math.max(0, Math.floor((Math.min(ay, m.b[1]) - r) / cy));
        const j1 = Math.min(ny - 1, Math.ceil((Math.max(ay, m.b[1]) + r) / cy));
        const i0 = Math.max(0, Math.floor((Math.min(ax, m.b[0]) - r) / cx));
        const i1 = Math.min(nx - 1, Math.ceil((Math.max(ax, m.b[0]) + r) / cx));
        for (let j = j0; j <= j1; j++)
          for (let i = i0; i <= i1; i++) {
            const x = (i + 0.5) * cx - ax;
            const y = (j + 0.5) * cy - ay;
            const t = q > 1e-9 ? Math.max(0, Math.min(1, (x * dx + y * dy) / q)) : 1;
            const u = x - dx * t;
            const v = y - dy * t;
            if (u * u + v * v <= r * r) put(j * nx + i, q > 1e-9 ? az + dz * t : end, under);
          }
      } else if (m.k === 'area' || m.k === 'slot') poly(m.poly, m.b[2], under);
      else if (m.k === 'drop')
        for (const [x0, y0, x1, y1] of m.rects)
          for (let j = Math.max(0, Math.floor(y0 / cy)); j < Math.min(ny, Math.ceil(y1 / cy)); j++)
            for (let i = Math.max(0, Math.floor(x0 / cx)); i < Math.min(nx, Math.ceil(x1 / cx)); i++)
              G.t[j * nx + i] = -1;
    }
    return G;
  }
  function spans(loops, y) {
    const X = [];
    for (const P of loops)
      for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
        const a = P[j],
          b = P[i];
        if (a[1] > y !== b[1] > y) X.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]));
      }
    X.sort((p, q) => p - q);
    const o = [];
    for (let i = 0; i + 1 < X.length; i += 2) o.push([X[i], X[i + 1]]);
    return o;
  }
  function drawn(sol, L, B, T, c) {
    const G = grid(L, B, T, c),
      { nx, ny, cx, cy } = G;
    G.t.fill(-1);
    G.b.fill(T + 1);
    G.s = new Uint8Array(nx * ny);
    for (const f of sol.flat) {
      const z = Math.max(0, Math.min(T, f.z));
      for (let j = 0; j < ny; j++)
        for (const [x0, x1] of spans(f.loops, (j + 0.5) * cy))
          for (let i = Math.max(0, Math.ceil(x0 / cx - 0.5)); i <= Math.min(nx - 1, Math.floor(x1 / cx - 0.5)); i++) {
            const k = j * nx + i;
            const w = f.s ? Math.max(0, Math.min(T, f.z + f.s[0] * (i + 0.5) * cx + f.s[1] * (j + 0.5) * cy)) : z;
            if (f.up) {
              if (w > G.t[k]) {
                G.t[k] = w;
                G.s[k] = f.s ? 1 : 0;
              }
            } else if (w < G.b[k]) G.b[k] = w;
          }
    }
    return G;
  }
  /* 0 pareil · 1 il reste de la matière (dessus) · 2 (dessous) · 3 ouverture manquante · 4 trop enlevé */
  function code(S, D, i, tol) {
    const vs = S.t[i] <= S.b[i] + 0.01,
      vd = D.t[i] < 0;
    if (vs || vd) return vs === vd ? 0 : vd ? 3 : 4;
    if (S.t[i] - D.t[i] > tol) return 1;
    if (D.b[i] <= D.T && D.b[i] - S.b[i] > tol) return 2;
    return D.t[i] - S.t[i] > tol || S.b[i] - D.b[i] > tol ? 4 : 0;
  }

  /* ---------- Pose de la pièce ---------- */
  function poses(sol, L, B, T) {
    const d = sol.hi.map((v, i) => v - sol.lo[i]);
    const out = [];
    const P = [
      [0, 1, 2],
      [0, 2, 1],
      [1, 0, 2],
      [1, 2, 0],
      [2, 0, 1],
      [2, 1, 0]
    ];
    for (const p of P) {
      const e = Math.max(Math.abs(d[p[0]] - L), Math.abs(d[p[1]] - B), Math.abs(d[p[2]] - T));
      if (e > 6) continue;
      const par = [
        [0, 1, 2],
        [1, 2, 0],
        [2, 0, 1]
      ].some(q => q.every((v, i) => v === p[i]))
        ? 1
        : -1;
      for (let s = 0; s < 8; s++) {
        const g = [s & 1 ? -1 : 1, s & 2 ? -1 : 1, s & 4 ? -1 : 1];
        if (par * g[0] * g[1] * g[2] > 0) out.push({ p, g, e, d: [d[p[0]], d[p[1]], d[p[2]]] });
      }
    }
    return out;
  }
  function pose(sol, o) {
    const V = v => o.p.map((k, i) => o.g[i] * v[k]);
    const P = v => o.p.map((k, i) => (o.g[i] > 0 ? v[k] - sol.lo[k] : sol.hi[k] - v[k]));
    const T = o.d[2];
    const r = { flat: [], cyl: [], skip: 0 };
    for (const f of sol.faces) {
      if (f.t === 'plane') {
        const n = V(f.n).map(v => (f.same ? v : -v));
        if (Math.abs(n[2]) > 0.9999) {
          const l = f.loops.map(q => q.map(P));
          r.flat.push({ up: n[2] > 0, z: l[0][0][2], loops: l });
        } else if (Math.abs(n[2]) > 0.02) {
          const l = f.loops.map(q => q.map(P)),
            p = l[0][0],
            s = [-n[0] / n[2], -n[1] / n[2]];
          r.flat.push({ up: n[2] > 0, z: p[2] - s[0] * p[0] - s[1] * p[1], s, loops: l });
        }
      } else if (f.t === 'cyl') {
        const n = V(f.n),
          k = [0, 1, 2].findIndex(i => Math.abs(n[i]) > 0.9999);
        if (k < 0) {
          r.skip++;
          continue;
        }
        if (f.same) {
          if (k < 2) r.skip++;
          continue;
        }
        const c = P(f.o),
          s = f.loops.flat().map(q => P(q)[k]);
        const by = {};
        f.arcs.forEach(a => {
          const z = P(a.o)[k].toFixed(2);
          by[z] = (by[z] || 0) + a.d;
        });
        r.cyl.push({ k, c, R: f.R, a: Math.min(...s), b: Math.max(...s), by });
      } else r.skip++;
    }
    const G = [];
    for (const q of r.cyl.sort((a, b) => a.a - b.a)) {
      const g = G.find(
        h =>
          h.k === q.k &&
          Math.abs(h.R - q.R) < 0.02 &&
          [0, 1, 2].every(i => i === q.k || Math.abs(h.c[i] - q.c[i]) < 0.05) &&
          q.a - h.b < 3.2 * q.R
      );
      if (g) {
        g.b = Math.max(g.b, q.b);
        for (const z in q.by) g.by[z] = (g.by[z] || 0) + q.by[z];
      } else G.push({ ...q, by: { ...q.by } });
    }
    r.holes = G.filter(h => Math.max(0, ...Object.values(h.by)) > 6.1);
    r.T = T;
    return r;
  }

  /* ---------- Comparaison ---------- */
  CNC.compareStep = function (job, build, solids, tools) {
    const J = job.fin || job.stock;
    const L = J.x1 - J.x0;
    const B = J.y1 - J.y0;
    const T = J.t;
    const near = Math.max(4, Math.max(L, B) / 160);
    let best = null;
    job.ops.forEach(o => {
      o.known = !!(tools && tools[o.tool] > 0);
    });
    const coarse = simulate(build, L, B, T, near);
    for (const sol of solids)
      for (const o of poses(sol, L, B, T)) {
        const q = pose(sol, o),
          D = drawn(q, L, B, T, near);
        let s = o.e * 5;
        for (let i = 0; i < D.t.length; i++) if (code(coarse, D, i, 0.3)) s++;
        for (const h of q.holes) if (!twin(h, job, L, B, T)) s += 6;
        if (!best || s < best.s) best = { s, o, q };
      }
    const out = [];
    const say = (lvl, text, p, shape, op) => out.push({ lvl, text, p, shape, op: op === undefined ? -1 : op });
    if (!best) {
      const d = solids
        .map(s =>
          s.hi
            .map((v, i) => v - s.lo[i])
            .sort((a, b) => b - a)
            .map(F)
            .join(' × ')
        )
        .slice(0, 4);
      say(
        'erreur',
        'Dimensions différentes : le programme fait ' +
          [L, B, T].map(F).join(' × ') +
          ' mm, le dessin ' +
          d.join(' ou ') +
          ' mm. Comparaison impossible'
      );
      return { list: out, skip: 0, parts: solids.length };
    }
    const { q, o } = best;
    if (o.e > 0.05)
      say(
        'attention',
        'Dimensions : programme ' + [L, B, T].map(F).join(' × ') + ' mm, dessin ' + o.d.map(F).join(' × ') + ' mm'
      );
    const c = Math.max(1, Math.sqrt((L * B) / 2.6e6));
    const S = simulate(build, L, B, T, c);
    const D = drawn(q, L, B, T, c);
    const { nx, ny, cx, cy } = S;
    const n = nx * ny;
    const K = new Uint8Array(n);
    const at = (x, y) =>
      Math.max(0, Math.min(ny - 1, Math.floor(y / cy))) * nx + Math.max(0, Math.min(nx - 1, Math.floor(x / cx)));
    for (let i = 0; i < n; i++) K[i] = code(S, D, i, 0.3);
    const mask = (x, y, r) => {
      for (let j = Math.max(0, Math.floor((y - r) / cy)); j <= Math.min(ny - 1, Math.ceil((y + r) / cy)); j++)
        for (let i = Math.max(0, Math.floor((x - r) / cx)); i <= Math.min(nx - 1, Math.ceil((x + r) / cx)); i++)
          if (Math.hypot((i + 0.5) * cx - x, (j + 0.5) * cy - y) <= r) K[j * nx + i] = 0;
    };
    // Trous du dessin
    const used = new Set();
    for (const h of q.holes) {
      const w = twin(h, job, L, B, T),
        R = h.R,
        len = h.b - h.a,
        dia = 'Ø' + F(2 * R);
      if (h.k === 2) {
        const thr = h.a < 0.1 && h.b > T - 0.1;
        const pos = 'X ' + F(h.c[0]) + ', Y ' + F(h.c[1]);
        const sh = { k: 'cyl', a: [h.c[0], h.c[1], h.a], u: [0, 0, 1], r: R, l: len };
        if (w) {
          used.add(w.g);
          if (Math.abs(w.g.d / 2 - R) > 0.11 && w.sure)
            say(
              'erreur',
              'Diamètre différent en ' + pos + ' : dessin ' + dia + ', programme Ø' + F(w.g.d),
              [h.c[0], h.c[1], h.b],
              sh,
              w.op
            );
          else {
            const dn = w.g.dir[2] < 0;
            const zp = w.g.through ? (dn ? 0 : T) : dn ? w.g.p[2] - w.g.depth : w.g.p[2] + w.g.depth;
            const zd = dn ? h.a : h.b;
            const e = dn ? zp - zd : zd - zp;
            if (thr ? e > 0.1 : Math.abs(e) > 0.5)
              say(
                e > 0 ? 'erreur' : 'attention',
                'Profondeur différente en ' +
                  pos +
                  ' (' +
                  dia +
                  ') : ' +
                  (thr
                    ? "le dessin traverse, le programme s'arrête à " + F(w.g.depth) + ' mm'
                    : 'dessin ' + F(dn ? T - zd : zd) + ' mm, programme ' + F(dn ? T - zp : zp) + ' mm'),
                [h.c[0], h.c[1], h.b],
                sh,
                w.op
              );
          }
          mask(h.c[0], h.c[1], Math.max(R, w.g.d / 2) + 1.6);
          continue;
        }
        let made = true;
        for (const [a, e] of [
          [0, 0],
          [0.7, 0],
          [-0.7, 0],
          [0, 0.7],
          [0, -0.7]
        ]) {
          const i = at(h.c[0] + a * R, h.c[1] + e * R);
          if (S.t[i] > S.b[i] + 0.01 && !(S.t[i] <= h.a + 0.4 || S.b[i] >= h.b - 0.4)) made = false;
        }
        if (!made) {
          say(
            'erreur',
            'Il manque un trou ' +
              dia +
              (thr
                ? ' traversant'
                : ', prof. ' +
                  F(h.b > T - 0.1 ? T - h.a : len) +
                  ' mm' +
                  (h.b > T - 0.1 ? '' : h.a < 0.1 ? ', par-dessous' : '')) +
              ' en ' +
              pos,
            [h.c[0], h.c[1], h.b],
            sh
          );
          mask(h.c[0], h.c[1], R + 1.6);
        }
      } else {
        const M = h.k ? B : L;
        const lowSide = h.a <= M - h.b;
        const side = h.k ? (lowSide ? 'avant' : 'arrière') : lowSide ? 'gauche' : 'droit';
        const u = [0, 0, 0];
        u[h.k] = lowSide ? 1 : -1;
        const s0 = h.c.slice();
        s0[h.k] = lowSide ? h.a : h.b;
        const pos = 'chant ' + side + ', ' + (h.k ? 'X ' + F(h.c[0]) : 'Y ' + F(h.c[1])) + ', Z ' + F(h.c[2]);
        const sh = { k: 'cyl', a: s0, u, r: R, l: len };
        if (!w) say('erreur', 'Il manque un trou ' + dia + ', prof. ' + F(len) + ' mm : ' + pos, s0, sh);
        else {
          used.add(w.g);
          if (Math.abs(w.g.d / 2 - R) > 0.11 && w.sure)
            say(
              'erreur',
              'Diamètre différent : dessin ' + dia + ', programme Ø' + F(w.g.d) + ' (' + pos + ')',
              s0,
              sh,
              w.op
            );
          else if (Math.abs(w.g.depth - len) > 0.5)
            say(
              w.g.depth < len ? 'erreur' : 'attention',
              'Profondeur différente : dessin ' + F(len) + ' mm, programme ' + F(w.g.depth) + ' mm (' + pos + ')',
              s0,
              sh,
              w.op
            );
        }
      }
    }
    // Trous du programme absents du dessin
    const slits = job.ops.map((op, oi) => (!op.off && op.geo.some(g => g.k === 'slit') ? oi : -1)).filter(i => i >= 0);
    if (slits.length)
      say(
        'info',
        'Rainures Clamex (étapes ' +
          slits.map(i => i + 1).join(', ') +
          ') : à comparer à la main, les rainures de chant du dessin ne sont pas lues',
        job.ops[slits[0]].geo[0].p,
        null,
        slits[0]
      );
    job.ops.forEach((op, oi) => {
      if (!op.off)
        op.geo.forEach(g => {
          if (g.k === 'slit') return;
          if (g.k !== 'hole' || used.has(g)) return;
          const z = Math.abs(g.dir[2]) > 0.99;
          if (z) {
            const i = at(g.p[0], g.p[1]),
              dn = g.dir[2] < 0,
              end = g.through ? (dn ? 0 : T) : g.p[2] + g.dir[2] * g.depth;
            mask(g.p[0], g.p[1], g.d / 2 + 1.6);
            if (D.t[i] < 0 || (dn ? D.t[i] <= end + 0.5 : D.b[i] >= end - 0.5)) return;
          }
          say(
            'attention',
            'En trop : trou Ø' +
              F(g.d) +
              " de l'étape " +
              (oi + 1) +
              ' absent du dessin (X ' +
              F(g.p[0]) +
              ', Y ' +
              F(g.p[1]) +
              ')',
            g.p,
            null,
            oi
          );
        });
    });
    // Zones : on ignore un liseré d'une case, puis on regroupe
    const rt = Math.max(
      0,
      ...build.moves.filter(m => m.k === 'line' && job.ops[m.op].kind !== 'percage').map(m => m.r)
    );
    const E = new Uint8Array(n);
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i,
          v = K[k];
        if (!v) continue;
        let ok = true;
        for (let y = -1; y <= 1 && ok; y++)
          for (let x = -1; x <= 1; x++) {
            const a = i + x,
              b = j + y;
            if (a >= 0 && b >= 0 && a < nx && b < ny && !K[b * nx + a]) {
              ok = false;
              break;
            }
          }
        if (ok) E[k] = v;
      }
    // Sciages inclinés : dépassement voulu au fond et bande de déchet entre deux traits, dits une seule fois
    const saw = job.ops.findIndex(o => !o.off && o.geo.some(g => g.k === 'bevel'));
    if (saw >= 0) {
      let deep = 0,
        web = 0;
      for (let k = 0; k < n; k++)
        if (E[k] === 4 && S.v[k] && S.t[k] > S.b[k] && D.t[k] - S.t[k] < 3) {
          deep = Math.max(deep, D.t[k] - S.t[k]);
          E[k] = 0;
        }
      for (let j = 0; j < ny; j++) {
        let q = 0;
        for (let i = 1, a = -1; i < nx; i++) {
          const k = j * nx + i,
            v = S.v[k];
          if (!v && S.v[k - 1]) a = i;
          else if (v && !S.v[k - 1] && a > 0) {
            let low = (i - a) * cx < 15;
            for (let x = a; x < i && low; x++)
              if (S.t[j * nx + x] - D.t[j * nx + x] < 5 || D.t[j * nx + x] < 0) low = false;
            if (low) {
              q++;
              for (let x = a - 2; x < i + 2; x++) if (K[j * nx + x] === 1) E[j * nx + x] = 0;
            }
            a = -1;
          }
        }
        web = Math.max(web, q);
      }
      if (deep > 0.3)
        say(
          'info',
          "Les coupes inclinées descendent jusqu'à " + F(deep) + ' mm sous le fond du dessin',
          null,
          null,
          saw
        );
      if (web)
        say(
          'info',
          'Fond des rainures inclinées : la lame laisse une bande de bois entre les deux coupes (' + web + ' rainures)',
          null,
          null,
          saw
        );
    }
    const st = [];
    let zones = 0;
    for (let s = 0; s < n; s++) {
      const v = E[s];
      if (!v) continue;
      const zt = D.t[s],
        zb = D.b[s],
        ramp = D.s[s],
        cells = [];
      st.push(s);
      E[s] = 0;
      let x0 = nx,
        x1 = 0,
        y0 = ny,
        y1 = 0;
      while (st.length) {
        const k = st.pop(),
          i = k % nx,
          j = (k - i) / nx;
        cells.push(k);
        x0 = Math.min(x0, i);
        x1 = Math.max(x1, i);
        y0 = Math.min(y0, j);
        y1 = Math.max(y1, j);
        for (const [w, ok] of [
          [k - 1, i > 0],
          [k + 1, i < nx - 1],
          [k - nx, j > 0],
          [k + nx, j < ny - 1]
        ])
          if (
            ok &&
            E[w] === v &&
            D.s[w] === ramp &&
            Math.abs(D.t[w] - (ramp ? D.t[k] : zt)) < (ramp ? 4 * c : 0.05) &&
            Math.abs(D.b[w] - zb) < 0.05
          ) {
            E[w] = 0;
            st.push(w);
          }
      }
      const area = cells.length * cx * cy;
      if (area < Math.max(6, 0.3 * rt * rt)) continue;
      if (++zones > 60) break;
      const mid = cells[cells.length >> 1];
      const mx = ((mid % nx) + 0.5) * cx;
      const my = (Math.floor(mid / nx) + 0.5) * cy;
      const bb = [(x0 - 1) * cx, (x1 + 2) * cx, (y0 - 1) * cy, (y1 + 2) * cy].map((w, i) =>
        Math.max(0, Math.min(i < 2 ? L : B, w))
      );
      const f =
        v < 3 &&
        q.flat.find(
          g =>
            !g.s &&
            g.up === (v === 1) &&
            Math.abs(g.z - (v === 1 ? zt : zb)) < 0.05 &&
            spans(g.loops, my).some(([a, b]) => mx >= a && mx <= b)
        );
      if (f) {
        const X = f.loops.flat().map(p => p[0]);
        const Y = f.loops.flat().map(p => p[1]);
        const e = [Math.min(...X), Math.max(...X), Math.min(...Y), Math.max(...Y)];
        if (e.every((w, i) => Math.abs(w - bb[i]) < 3 * c + 2)) for (let i = 0; i < 4; i++) bb[i] = e[i];
      }
      const l = bb[1] - bb[0];
      const b = bb[3] - bb[2];
      const w = Math.min(l, b);
      const edge = bb[0] < 1 || bb[2] < 1 || bb[1] > L - 1 || bb[3] > B - 1;
      const where = 'X ' + F(bb[0]) + ' à ' + F(bb[1]) + ', Y ' + F(bb[2]) + ' à ' + F(bb[3]);
      const dep =
        v === 1
          ? ramp
            ? cells.reduce((m, k) => Math.max(m, S.t[k] - D.t[k]), 0)
            : S.t[mid] - zt
          : v === 2
            ? zb - S.b[mid]
            : v === 3
              ? S.t[mid] - S.b[mid]
              : 0;
      const name =
        ramp && v < 3
          ? 'une pente'
          : v === 3
            ? edge
              ? 'une découpe au bord'
              : 'une ouverture'
            : edge && Math.max(l, b) > 1.5 * w
              ? 'une battue ou rainure au bord'
              : Math.max(l, b) > 6 * w
                ? 'une rainure'
                : 'une poche';
      const sh = { k: 'zone', z: v === 2 ? 0 : T, low: v === 2, runs: runs(cells, nx, cx, cy), extra: v === 4 };
      say(
        'erreur',
        v === 4
          ? 'En trop : le programme enlève de la matière que le dessin garde (' + where + ')'
          : 'Il manque ' +
              name +
              ' : ' +
              F(l) +
              ' × ' +
              F(b) +
              ' mm' +
              (v === 3
                ? ', traversante'
                : (ramp ? ", jusqu'à " : ', prof. ') + F(dep) + ' mm ' + (v === 1 ? 'sur le dessus' : 'par-dessous')) +
              ' (' +
              where +
              ')',
        [(bb[0] + bb[1]) / 2, (bb[2] + bb[3]) / 2, v === 2 ? 0 : T],
        sh
      );
    }
    const rank = { erreur: 0, attention: 1, info: 2 };
    out.sort((a, b) => rank[a.lvl] - rank[b.lvl]);
    return { list: out, skip: q.skip, parts: solids.length };
  };
  function runs(cells, nx, cx, cy) {
    const s = cells.slice().sort((a, b) => a - b),
      R = [];
    let a = s[0],
      p = a;
    const put = () => {
      const j = Math.floor(a / nx);
      R.push([(a % nx) * cx, j * cy, ((p % nx) + 1) * cx, (j + 1) * cy]);
    };
    for (let i = 1; i < s.length; i++) {
      if (s[i] !== p + 1 || s[i] % nx === 0) {
        put();
        a = s[i];
      }
      p = s[i];
    }
    put();
    return R;
  }
  function twin(h, job) {
    let r = null;
    job.ops.forEach((op, oi) => {
      if (!op.off)
        op.geo.forEach(g => {
          if (g.k !== 'hole' || Math.abs(g.dir[h.k]) < 0.99) return;
          let e = 0;
          for (let i = 0; i < 3; i++) if (i !== h.k) e = Math.max(e, Math.abs(g.p[i] - h.c[i]));
          if (e > 0.6) return;
          const s = g.p[h.k];
          if (h.k < 2 && (s < h.a - 3 || s > h.b + 3)) return;
          const q = { g, op: oi, sure: g.dia > 0 || !op.tool || op.known, e: Math.abs((g.d || 0) / 2 - h.R) };
          if (!r || q.e < r.e) r = q;
        });
    });
    return r;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
