/* VisuCNC — visualiseur WebGL2 léger, sans bibliothèque externe.
   1) Chaque mouvement d'outil est dessiné dans deux cartes de hauteur (dessus, dessous) : la matière restante.
   2) Faces, fonds et parois sont de simples triangles ; la carte sert à cacher ce qu'un autre usinage a enlevé.
   Aucune boucle dans les programmes graphiques : ils doivent tourner sur les puces graphiques modestes. */
(function () {
  'use strict';
  const { VS_H, FS_H, VS_M, FS_M, VS_L, FS_L, VS_T, FS_T } = CNC.shaders;
  const M4 = {
    mul(a, b) {
      const o = new Float32Array(16);
      for (let c = 0; c < 4; c++)
        for (let r = 0; r < 4; r++)
          o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
      return o;
    },
    persp(f, a, n, z) {
      const t = 1 / Math.tan(f / 2);
      return new Float32Array([
        t / a,
        0,
        0,
        0,
        0,
        t,
        0,
        0,
        0,
        0,
        (z + n) / (n - z),
        -1,
        0,
        0,
        (2 * z * n) / (n - z),
        0
      ]);
    },
    look(e, c, u) {
      const s = (a, b) => a.map((v, i) => v - b[i]);
      const nr = a => {
        const l = Math.hypot(...a);
        return a.map(v => v / l);
      };
      const x = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      const d = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
      const f = nr(s(c, e)),
        r = nr(x(f, u)),
        q = x(r, f);
      return {
        m: new Float32Array([
          r[0],
          q[0],
          -f[0],
          0,
          r[1],
          q[1],
          -f[1],
          0,
          r[2],
          q[2],
          -f[2],
          0,
          -d(r, e),
          -d(q, e),
          d(f, e),
          1
        ]),
        r,
        u: q,
        f
      };
    },
    inv(m) {
      const a = Array.from(m),
        o = new Array(16),
        b = [];
      for (let i = 0; i < 4; i++) {
        b.push([
          a[i],
          a[4 + i],
          a[8 + i],
          a[12 + i],
          i === 0 ? 1 : 0,
          i === 1 ? 1 : 0,
          i === 2 ? 1 : 0,
          i === 3 ? 1 : 0
        ]);
      }
      for (let c = 0; c < 4; c++) {
        let p = c;
        for (let r = c + 1; r < 4; r++) if (Math.abs(b[r][c]) > Math.abs(b[p][c])) p = r;
        [b[c], b[p]] = [b[p], b[c]];
        const d = b[c][c];
        for (let k = 0; k < 8; k++) b[c][k] /= d;
        for (let r = 0; r < 4; r++)
          if (r !== c) {
            const f = b[r][c];
            for (let k = 0; k < 8; k++) b[r][k] -= f * b[c][k];
          }
      }
      for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) o[c * 4 + r] = b[r][4 + c];
      return new Float32Array(o);
    }
  };
  const NOMAP = new Set(['cyl', 'slit', 'move', 'flip', 'bevel', 'loose']);
  const KINDS = ['percage', 'chant', 'fraisage', 'rainure', 'poche', 'autre'];

  CNC.Viewer = class {
    constructor(canvas, onChange) {
      this.cv = canvas;
      this.onChange = onChange || (() => {});
      const gl = (this.gl = canvas.getContext('webgl2', {
        antialias: true,
        alpha: true,
        premultipliedAlpha: false,
        preserveDrawingBuffer: false
      }));
      if (!gl) throw new Error('WebGL 2 indisponible');
      this.cam = { yaw: -0.55, pitch: 0.85, dist: 900, c: [0, 0, 0] };
      this.sel = -1;
      this.paths = false;
      this.tint = 0;
      this.showDiff = true;
      this.rawView = true;
      this.time = 0;
      this.build = null;
      this.maxMap = 4096;
      this.colors = {
        wood: [0.86, 0.73, 0.55],
        core: [0.72, 0.57, 0.4],
        acc: [0.12, 0.37, 0.6],
        line: [0.1, 0.1, 0.12],
        tool: [0.55, 0.58, 0.62],
        kinds: [
          [0.27, 0.49, 0.65],
          [0.5, 0.42, 0.66],
          [0.8, 0.55, 0.25],
          [0.31, 0.56, 0.43],
          [0.71, 0.33, 0.37],
          [0.5, 0.5, 0.5]
        ]
      };
      this.init();
      this.controls();
      this.losses = 0;
      this.onLost = n => {
        const f = document.getElementById('fail');
        f.hidden = !n;
        f.querySelector('p').textContent =
          n > 3
            ? "La carte graphique a interrompu l'affichage 3D plusieurs fois. Redémarrer VisuCNC et mettre à jour le pilote graphique."
            : "La carte graphique a interrompu l'affichage 3D. Nouvel essai en qualité réduite…";
      };
      canvas.addEventListener('webglcontextlost', e => {
        e.preventDefault();
        this.lost = true;
        this.losses++;
        this.onLost(this.losses);
      });
      canvas.addEventListener('webglcontextrestored', () => {
        if (this.losses > 3) return;
        this.maxMap = Math.max(1024, this.maxMap / 2);
        this.lost = false;
        this.init();
        if (this.job) this.load(this.job, this.build, true);
        this.onLost(0);
      });
      this.ro = new ResizeObserver(() => this.draw());
      this.ro.observe(canvas);
    }
    prog(v, f) {
      const gl = this.gl,
        p = gl.createProgram();
      for (const [t, s] of [
        [gl.VERTEX_SHADER, v],
        [gl.FRAGMENT_SHADER, f]
      ]) {
        const h = gl.createShader(t);
        gl.shaderSource(h, s);
        gl.compileShader(h);
        if (!gl.getShaderParameter(h, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(h));
        gl.attachShader(p, h);
      }
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
      const u = {};
      for (let i = 0, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i < n; i++) {
        const k = gl.getActiveUniform(p, i).name.replace('[0]', '');
        u[k] = gl.getUniformLocation(p, k);
      }
      return { p, u };
    }
    init() {
      const gl = this.gl;
      this.pH = this.prog(VS_H, FS_H);
      this.nCut = Math.max(16, Math.min(200, Math.floor((gl.getParameter(gl.MAX_FRAGMENT_UNIFORM_VECTORS) - 40) / 3)));
      this.pM = this.prog(VS_M, FS_M.replace('NCUT', String(this.nCut)));
      this.pQ = null; // sonde, compilée à la première utilisation
      this.pL = this.prog(VS_L, FS_L);
      this.pT = this.prog(VS_T, FS_T);
      this.maps = null;
      const mk = (pr, defs) => {
        const v = gl.createVertexArray(),
          b = gl.createBuffer();
        gl.bindVertexArray(v);
        gl.bindBuffer(gl.ARRAY_BUFFER, b);
        const st = defs.reduce((a, d) => a + d[1], 0) * 4;
        let o = 0;
        for (const [n, c] of defs) {
          const l = gl.getAttribLocation(pr.p, n);
          if (l >= 0) {
            gl.enableVertexAttribArray(l);
            gl.vertexAttribPointer(l, c, gl.FLOAT, false, st, o);
          }
          o += c * 4;
        }
        gl.bindVertexArray(null);
        return { v, b, n: 0 };
      };
      this.gH = mk(this.pH, [['a', 4]]);
      this.gP = mk(this.pH, [['a', 4]]);
      this.gL = mk(this.pL, [
        ['a', 3],
        ['k', 1]
      ]);
      this.gA = mk(this.pL, [
        ['a', 3],
        ['k', 1]
      ]);
      this.gZ = mk(this.pL, [
        ['a', 3],
        ['k', 1]
      ]);
      this.gD = mk(this.pL, [
        ['a', 3],
        ['k', 1]
      ]);
      const M = [
        ['a', 4],
        ['n', 4]
      ];
      this.gB = mk(this.pM, M);
      this.gF = mk(this.pM, M);
      this.gQ = mk(this.pM, M);
      this.gT = mk(this.pT, [
        ['a', 3],
        ['n', 3]
      ]);
      const t = [];
      const N = 40;
      const P = (i, z) => [Math.cos((i * 2 * Math.PI) / N), Math.sin((i * 2 * Math.PI) / N), z];
      for (let i = 0; i < N; i++) {
        const a = P(i, 0),
          b = P(i + 1, 0),
          c = P(i, 1),
          d = P(i + 1, 1),
          na = [a[0], a[1], 0],
          nb = [b[0], b[1], 0];
        t.push(
          ...a,
          ...na,
          ...b,
          ...nb,
          ...c,
          ...na,
          ...c,
          ...na,
          ...b,
          ...nb,
          ...d,
          ...nb,
          0,
          0,
          1,
          0,
          0,
          1,
          ...c,
          0,
          0,
          1,
          ...d,
          0,
          0,
          1,
          0,
          0,
          0,
          0,
          0,
          -1,
          ...b,
          0,
          0,
          -1,
          ...a,
          0,
          0,
          -1
        );
      }
      this.put(this.gT, t, 6);
      this.tKind = gl.createTexture();
    }
    put(g, arr, st) {
      const gl = this.gl;
      gl.bindBuffer(gl.ARRAY_BUFFER, g.b);
      gl.bufferData(gl.ARRAY_BUFFER, arr instanceof Float32Array ? arr : new Float32Array(arr), gl.DYNAMIC_DRAW);
      g.n = arr.length / st;
    }

    /* Charge un job : cartes, trajectoires, perçages de chant. */
    load(job, build, keep) {
      if (this.lost) {
        this.job = job;
        this.build = build;
        return;
      }
      const gl = this.gl,
        S = job.stock;
      this.job = job;
      this.build = build;
      const W = S.x1 - S.x0,
        H = S.y1 - S.y0;
      const max = Math.min(this.maxMap, gl.getParameter(gl.MAX_TEXTURE_SIZE));
      const k = Math.min(max / Math.max(W, H), 16);
      const tw = Math.max(16, Math.round(W * k));
      const th = Math.max(16, Math.round(H * k));
      if (!this.maps || this.maps.w !== tw || this.maps.h !== th) {
        if (this.maps) {
          this.maps.t.forEach(t => gl.deleteTexture(t));
          this.maps.f.forEach(f => gl.deleteFramebuffer(f));
          this.maps.d.forEach(d => gl.deleteRenderbuffer(d));
        }
        this.maps = { w: tw, h: th, t: [], f: [], d: [] };
        for (let i = 0; i < 2; i++) {
          const t = gl.createTexture(),
            f = gl.createFramebuffer(),
            d = gl.createRenderbuffer();
          gl.bindTexture(gl.TEXTURE_2D, t);
          gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, tw, th);
          for (const [p, v] of [
            [gl.TEXTURE_MIN_FILTER, gl.NEAREST],
            [gl.TEXTURE_MAG_FILTER, gl.NEAREST],
            [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
            [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]
          ])
            gl.texParameteri(gl.TEXTURE_2D, p, v);
          gl.bindRenderbuffer(gl.RENDERBUFFER, d);
          gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, tw, th);
          gl.bindFramebuffer(gl.FRAMEBUFFER, f);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
          gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, d);
          this.maps.t.push(t);
          this.maps.f.push(f);
          this.maps.d.push(d);
        }
      }
      // Géométrie d'enlèvement : les mouvements du dessus puis ceux du dessous
      const big = build.moves.length > 4000,
        v = [[], []];
      this.rng = [[], []];
      build.moves.forEach(m => {
        for (let f = 0; f < 2; f++) this.rng[f].push(v[f].length / 4);
        if (!NOMAP.has(m.k)) this.tris(v[m.face === 'bottom' ? 1 : 0], m, 1, big ? 14 : 48);
      });
      for (let f = 0; f < 2; f++) this.rng[f].push(v[f].length / 4);
      const n0 = v[0].length,
        all = new Float32Array(n0 + v[1].length);
      all.set(v[0]);
      all.set(v[1], n0);
      this.base1 = n0 / 4;
      this.put(this.gH, all, 4);
      // Petits segments qui tournent peu : morceaux d'un arc, donc paroi courbe
      build.moves.forEach((m, i) => {
        const q = build.moves[i - 1];
        if (m.k !== 'line' || m.lead || !q || q.lead || q.k !== 'line' || q.op !== m.op) return;
        const [ax, ay, bx, by] = [q.b[0] - q.a[0], q.b[1] - q.a[1], m.b[0] - m.a[0], m.b[1] - m.a[1]];
        const la = Math.hypot(ax, ay);
        const lb = Math.hypot(bx, by);
        const turn = Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by));
        if (turn < 0.004 || turn > 0.19) return;
        // les pas d'un arc se ressemblent ; un segment bien plus long que son voisin est une droite
        if (la < 30 && la < 2.5 * lb) q.round = true;
        if (lb < 30 && lb < 2.5 * la) m.round = true;
      });
      const w = [];
      this.wr = [];
      build.moves.forEach(m => {
        this.wr.push(w.length / 8);
        this.solid(w, m, 1, big ? 14 : 48);
      });
      this.wr.push(w.length / 8);
      this.solids = new Float32Array(w);
      this.wallList = null;
      this.put(this.gF, this.solids, 8);
      const ln = [];
      build.moves.forEach(m => {
        if (m.k === 'area' || m.k === 'slot') {
          const p = m.poly;
          for (let i = 0; i < p.length; i++) {
            const q = p[(i + 1) % p.length];
            ln.push(p[i][0], p[i][1], m.b[2], m.op, q[0], q[1], m.b[2], m.op);
          }
        } else if (!m.lead && m.k !== 'drop' && m.k !== 'flip') ln.push(...m.a, m.op, ...m.b, m.op);
      });
      this.put(this.gL, ln, 4);
      const lo = [];
      build.moves.forEach(m => {
        if (m.k === 'line' && m.face !== 'bottom' && Math.min(m.a[2], m.b[2]) < -0.01) {
          const t = [];
          this.tris(t, m, 1, big ? 10 : 24);
          for (let i = 0; i < t.length; i += 4) lo.push(t[i], t[i + 1], -0.8, 0);
        }
      });
      this.put(this.gZ, lo, 4);
      this.hasLow = lo.length > 0;
      const l = Math.max(30, Math.min(W, H) * 0.16),
        ax = [];
      for (let i = 0; i < 3; i++) {
        const e = [0, 0, 0];
        e[i] = l * (i === 2 ? 0.8 : 1);
        ax.push(0, 0, 0, i, ...e, i);
      }
      this.axLen = l;
      this.put(this.gA, ax, 4);
      const rows = Math.max(1, Math.ceil(job.ops.length / 1024)),
        kd = new Uint8Array(4096 * rows);
      job.ops.forEach((o, i) => {
        const c = this.colors.kinds[Math.max(0, KINDS.indexOf(o.kind))];
        for (let q = 0; q < 3; q++) kd[i * 4 + q] = c[q] * 255;
      });
      gl.bindTexture(gl.TEXTURE_2D, this.tKind);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1024, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, kd);
      this.nearest();
      {
        const side = [0, 0];
        job.ops.forEach(o => {
          if (!o.off)
            o.geo.forEach(g => {
              if ((g.k === 'hole' || g.k === 'slit') && Math.abs(g.dir[0]) > 0.9) side[g.dir[0] > 0 ? 0 : 1]++;
            });
        });
        this.isoYaw = side[0] ? -0.9 : side[1] ? 0.9 : -0.5;
      } // vue 3D tournée vers les perçages de chant
      this.done = 0;
      this.clear();
      this.flips = build.moves.filter(m => m.k === 'flip' && m.turn);
      this.time = keep ? Math.min(this.time, build.total) : build.total;
      if (this.time >= build.total) this.rest = true;
      this.carve();
      if (!keep) this.view('iso');
      else this.draw();
    }
    nearest() {
      const gl = this.gl;
      for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST);
    }
    part(m, f) {
      // rainure : portion déjà sciée
      if (m.k !== 'slot') return m.poly;
      const [a, b, c, d] = m.poly;
      const L = (p, q) => [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f];
      return [a, L(a, b), L(d, c), d];
    }
    tris(o, m, f, N) {
      // f = fraction exécutée du mouvement
      if (m.k === 'drop') {
        if (f >= 0.5)
          for (const [a, b, c, d] of m.rects)
            for (const [x, y] of [
              [a, b],
              [c, b],
              [c, d],
              [a, b],
              [c, d],
              [a, d]
            ])
              o.push(x, y, -1, m.op);
        return;
      }
      if (m.skip) return;
      const id = m.op,
        z = m.a[2] + (m.b[2] - m.a[2]) * f;
      if (m.k === 'area' || m.k === 'slot') {
        const p = this.part(m, f);
        for (let i = 0; i < p.length; i++) {
          const q = p[(i + 1) % p.length];
          o.push(
            (p[0][0] + p[p.length >> 1][0]) / 2,
            (p[0][1] + p[p.length >> 1][1]) / 2,
            z,
            id,
            p[i][0],
            p[i][1],
            z,
            id,
            q[0],
            q[1],
            z,
            id
          );
        }
        return;
      }
      const a = m.a;
      const b = [a[0] + (m.b[0] - a[0]) * f, a[1] + (m.b[1] - a[1]) * f, z];
      const r = m.r;
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const l = Math.hypot(dx, dy);
      const R = (r / Math.cos(Math.PI / N)) * 0.5 + r * 0.5;
      for (let i = 0; i < N; i++) {
        const p = (i * 2 * Math.PI) / N,
          q = ((i + 1) * 2 * Math.PI) / N;
        o.push(
          b[0],
          b[1],
          z,
          id,
          b[0] + R * Math.cos(p),
          b[1] + R * Math.sin(p),
          z,
          id,
          b[0] + R * Math.cos(q),
          b[1] + R * Math.sin(q),
          z,
          id
        );
      }
      if (l > 1e-6) {
        const nx = (-dy / l) * r,
          ny = (dx / l) * r;
        o.push(
          a[0] + nx,
          a[1] + ny,
          a[2],
          id,
          a[0] - nx,
          a[1] - ny,
          a[2],
          id,
          b[0] + nx,
          b[1] + ny,
          z,
          id,
          b[0] + nx,
          b[1] + ny,
          z,
          id,
          a[0] - nx,
          a[1] - ny,
          a[2],
          id,
          b[0] - nx,
          b[1] - ny,
          z,
          id
        );
      }
    }
    solid(o, m, f, N) {
      // fonds et parois visibles d'un mouvement
      const id = m.op;
      const S = this.job.stock;
      const up = m.face !== 'bottom';
      const nz = up ? 1 : -1;
      const e = up ? S.t : 0;
      const v = (x, y, z, a, b, c, k) => o.push(x, y, z, id, a, b, c, k);
      if (m.k === 'move' || m.k === 'drop' || m.k === 'flip' || m.skip) return;
      if (m.k === 'loose') {
        if (f >= 0.5) this.floor(o, m.v, id);
        return;
      }
      if (m.k === 'bevel') {
        // trait incliné : deux parois, le fond et le front de coupe
        const c = CNC.kerf(m, f);
        const q = [-m.h[1], m.h[0]];
        const n = Math.hypot(m.tan, 1);
        const P = (s, l, z) => [c.o[0] + m.h[0] * s + q[0] * l, c.o[1] + m.h[1] * s + q[1] * l, z];
        const put = (P, a, b, c) => [0, 1, 2, 0, 2, 3].forEach(i => v(P[i][0], P[i][1], P[i][2], a, b, c, 1.2));
        const A = l => [P(0, l, S.t), P(c.sf, l, c.z), P(c.sf + m.w, l, c.z + m.dz), P(c.s1, l, S.t)];
        const g = A(0);
        const k = A(c.l);
        const h = m.h;
        put([g[0], k[0], k[1], g[1]], h[0] / n, h[1] / n, m.tan / n);
        put([g[1], k[1], k[2], g[2]], (-h[0] * m.tan) / n, (-h[1] * m.tan) / n, 1 / n);
        put([g[2], k[2], k[3], g[3]], -h[0] / n, -h[1] / n, -m.tan / n);
        if (f < 1) c.rev ? put(g, q[0], q[1], 0) : put(k, -q[0], -q[1], 0);
        else if (m.wedge) this.floor(o, m.wedge, id);
        return;
      }
      if (m.k === 'slit') {
        // rainure de disque : ouverture sur le chant, large comme la corde
        const u = m.u;
        const d = f * Math.hypot(...m.b.map((k, i) => k - m.a[i]));
        const c = Math.sqrt(Math.max(0, 2 * m.R * d - d * d));
        const n = [-u[1], u[0]];
        const q = m.p.map((k, i) => k - u[i] * 0.12);
        const P = (s, h) => [q[0] + n[0] * c * s, q[1] + n[1] * c * s, q[2] + m.h * h];
        for (const p of [P(-1, -1), P(1, -1), P(1, 1), P(-1, -1), P(1, 1), P(-1, 1)])
          v(p[0], p[1], p[2], -u[0], -u[1], -u[2], 3);
        return;
      }
      if (m.k === 'cyl') {
        // perçage de chant : bouche du trou
        const u = m.u,
          q = Math.abs(u[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1];
        let r = [u[1] * q[2] - u[2] * q[1], u[2] * q[0] - u[0] * q[2], u[0] * q[1] - u[1] * q[0]];
        const l = Math.hypot(...r);
        r = r.map(c => c / l);
        const s = [u[1] * r[2] - u[2] * r[1], u[2] * r[0] - u[0] * r[2], u[0] * r[1] - u[1] * r[0]];
        const c = m.a.map((k, i) => k - u[i] * 0.12);
        const P = a => c.map((k, i) => k + m.r * (Math.cos(a) * r[i] + Math.sin(a) * s[i]));
        for (let i = 0; i < 32; i++)
          for (const p of [c, P((i * Math.PI) / 16), P(((i + 1) * Math.PI) / 16)])
            v(p[0], p[1], p[2], -u[0], -u[1], -u[2], 3);
        return;
      }
      const t = [];
      this.tris(t, m, f, N);
      for (let i = 0; i < t.length; i += 4) v(t[i], t[i + 1], t[i + 2], 0, 0, nz, 1);
      const wall = (x1, y1, z1, x2, y2, z2, a, b, round) => {
        v(x1, y1, z1, a, b, 0, round ? 2.1 : 2);
        v(x2, y2, z2, a, b, 0, round ? 2.1 : 2);
        v(x1, y1, e, a, b, 0, round ? 2.1 : 2);
        v(x1, y1, e, a, b, 0, round ? 2.1 : 2);
        v(x2, y2, z2, a, b, 0, round ? 2.1 : 2);
        v(x2, y2, e, a, b, 0, round ? 2.1 : 2);
      };
      const z = m.a[2] + (m.b[2] - m.a[2]) * f; // normales tournées vers le vide
      if (m.k === 'area' || m.k === 'slot') {
        const p = this.part(m, f);
        let ar = 0;
        p.forEach((c, i) => {
          const q = p[(i + 1) % p.length];
          ar += c[0] * q[1] - q[0] * c[1];
        });
        const g = ar > 0 ? 1 : -1;
        p.forEach((c, i) => {
          const q = p[(i + 1) % p.length],
            l = Math.hypot(q[0] - c[0], q[1] - c[1]);
          if (l > 1e-6) wall(c[0], c[1], z, q[0], q[1], z, (-g * (q[1] - c[1])) / l, (g * (q[0] - c[0])) / l);
        });
        return;
      }
      const a = m.a;
      const bx = a[0] + (m.b[0] - a[0]) * f;
      const by = a[1] + (m.b[1] - a[1]) * f;
      const r = m.r;
      const dx = bx - a[0];
      const dy = by - a[1];
      const l = Math.hypot(dx, dy);
      for (let i = 0; i < N; i++) {
        const p = (i * 2 * Math.PI) / N,
          q = ((i + 1) * 2 * Math.PI) / N,
          h = (p + q) / 2;
        wall(
          bx + r * Math.cos(p),
          by + r * Math.sin(p),
          z,
          bx + r * Math.cos(q),
          by + r * Math.sin(q),
          z,
          -Math.cos(h),
          -Math.sin(h),
          true
        );
      }
      if (l > 1e-6) {
        const nx = -dy / l,
          ny = dx / l;
        for (const g of [1, -1])
          wall(
            a[0] + g * nx * r,
            a[1] + g * ny * r,
            a[2],
            bx + g * nx * r,
            by + g * ny * r,
            z,
            -g * nx,
            -g * ny,
            m.round
          );
      }
    }
    floor(o, c, id) {
      // fond laissé quand le coin de bois est parti
      const d = this.job.stock.t - c.z,
        a = c.t0 * d,
        b = c.s1 + c.t1 * d;
      if (b <= a || b > 1e4) return;
      const q = [-c.h[1], c.h[0]];
      const P = (s, l) => [c.o[0] + c.h[0] * s + q[0] * l, c.o[1] + c.h[1] * s + q[1] * l, c.z];
      const Q = [P(a, 0), P(b, 0), P(b, c.l), P(a, c.l)];
      for (const i of [0, 1, 2, 0, 2, 3]) o.push(...Q[i], id, 0, 0, 1, 1.2);
    }
    cuts() {
      // traits inclinés déjà faits, et bois parti avec eux
      const M = this.build.moves;
      const L = new Map();
      const add = (m, f) => {
        if (m.k === 'bevel') {
          L.set(m.geo, CNC.kerf(m, f));
          if (m.wedge && f === 1 && this.noWedge) L.set(m, m.wedge);
        } else if (m.k === 'loose' && f >= 0.5) L.set(m, m.v);
      };
      for (let i = 0; i < this.done && i < M.length; i++) add(M[i], 1);
      const t = this.tip,
        prev = t && t.m.k === 'bevel' && L.get(t.m.geo);
      if (t) {
        add(t.m, t.f);
        if (prev) L.set(t, prev);
      }
      const o = [];
      for (const c of L.values())
        if (c && o.length < this.nCut * 12) o.push(...c.o, ...c.h, c.t0, c.s1, c.t1, c.l, c.z, c.sl, c.sf, 0);
      return new Float32Array(o);
    }
    shell() {
      // les six faces du panneau
      const B = this.box();
      const T = this.job.stock.t;
      const o = [];
      const q = (n, ...c) => [0, 1, 2, 0, 2, 3].forEach(i => o.push(...c[i], -1, ...n, 0));
      const { x0, y0, x1, y1 } = B;
      q([0, 0, 1], [x0, y0, T], [x1, y0, T], [x1, y1, T], [x0, y1, T]);
      q([0, 0, -1], [x0, y0, 0], [x1, y0, 0], [x1, y1, 0], [x0, y1, 0]);
      q([-1, 0, 0], [x0, y0, 0], [x0, y1, 0], [x0, y1, T], [x0, y0, T]);
      q([1, 0, 0], [x1, y0, 0], [x1, y1, 0], [x1, y1, T], [x1, y0, T]);
      q([0, -1, 0], [x0, y0, 0], [x1, y0, 0], [x1, y0, T], [x0, y0, T]);
      q([0, 1, 0], [x0, y1, 0], [x1, y1, 0], [x1, y1, T], [x0, y1, T]);
      this.put(this.gB, o, 8);
    }
    clear() {
      const gl = this.gl;
      for (const f of this.maps.f) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, f);
        gl.clearColor(1, 1, 0, 0);
        gl.clearDepth(1);
        gl.disable(gl.SCISSOR_TEST);
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    index(t) {
      const M = this.build.moves;
      let a = 0,
        b = M.length;
      while (a < b) {
        const m = (a + b) >> 1;
        if (M[m].t1 <= t + 1e-9) a = m + 1;
        else b = m;
      }
      return a;
    }
    /* Position de la pointe de l'outil, pour l'affichage en direct et la vue rapprochée. */
    tipPos() {
      const t = this.tip;
      return t ? t.m.a.map((v, i) => v + (t.m.b[i] - v) * t.f) : null;
    }
    look(p, d) {
      this.cam.c = p.slice();
      this.cam.dist = d || 220;
      if (Math.abs(this.cam.pitch) > 1.3) this.cam.pitch = 0.7;
      this.draw();
    }
    /* Tourne la vue vers le chant usiné s'il est caché. u = sens de travail de l'outil. */
    showSide(u) {
      const R = this.model();
      const n = [0, 1].map(i => -(R[i] * u[0] + R[4 + i] * u[1] + R[8 + i] * u[2]));
      const c = this.cam;
      const cp = Math.cos(c.pitch);
      const see = (Math.sin(c.yaw) * n[0] - Math.cos(c.yaw) * n[1]) * cp;
      if (see > 0.45) return;
      c.yaw = Math.atan2(n[0], -n[1]) + (n[0] > 0.5 ? -0.55 : 0.55);
      c.pitch = 0.5;
      if (!this.follow) this.fit();
      this.draw();
    }
    setFollow(on) {
      this.follow = on;
      if (on) {
        this.back = { ...this.cam, c: this.cam.c.slice() };
        this.cam.dist = 260;
        this.cam.pitch = 0.75;
      } else if (this.back) {
        Object.assign(this.cam, this.back);
        this.back = null;
      }
      this.draw();
    }
    /* Pièce retournée par l'opérateur : la pièce tourne, l'outil et la machine ne bougent pas. */
    model() {
      let M = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
      this.swing = 0;
      if (this.rest || !this.flips) return M;
      for (const f of this.flips) {
        if (this.time <= f.t0) break;
        const q = Math.min(1, (this.time - f.t0) / f.dur);
        const a = Math.PI * (q * q * (3 - 2 * q));
        const c = Math.cos(a);
        const s = Math.sin(a);
        const [x, y, z] = f.c;
        this.swing = Math.max(0, s);
        M = M4.mul(
          new Float32Array(
            f.turn === 'x'
              ? [c, 0, -s, 0, 0, 1, 0, 0, s, 0, c, 0, x - c * x - s * z, 0, z + s * x - c * z, 1]
              : [1, 0, 0, 0, 0, c, s, 0, 0, -s, c, 0, 0, y - c * y + s * z, z - s * y - c * z, 1]
          ),
          M
        );
      }
      return M;
    }
    world(p) {
      const m = this.model();
      return [0, 1, 2].map(i => m[i] * p[0] + m[4 + i] * p[1] + m[8 + i] * p[2] + m[12 + i]);
    }
    seek(t) {
      if (t < this.build.total - 1e-6) this.rest = false;
      this.time = Math.max(0, Math.min(this.build.total, t));
      if (this.lost) return;
      this.carve();
      this.draw();
    }
    carve() {
      const gl = this.gl,
        S = this.job.stock,
        M = this.build.moves,
        n = this.index(this.time);
      if (n < this.done || (this.partial !== undefined && this.partial > this.time)) {
        this.clear();
        this.done = 0;
      }
      gl.useProgram(this.pH.p);
      gl.uniform4f(this.pH.u.uS, S.x0, S.y0, S.x1 - S.x0, S.y1 - S.y0);
      gl.uniform1f(this.pH.u.uT, S.t);
      gl.viewport(0, 0, this.maps.w, this.maps.h);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.depthFunc(gl.LESS);
      gl.disable(gl.BLEND);
      gl.disable(gl.CULL_FACE);
      const cur = M[n],
        part = [[], []];
      let tip = null;
      this.partial = undefined;
      if (cur && this.time > cur.t0) {
        const f = (this.time - cur.t0) / cur.dur;
        this.partial = this.time;
        if (!NOMAP.has(cur.k)) this.tris(part[cur.face === 'bottom' ? 1 : 0], cur, f, 32);
        tip = { m: cur, f };
      }
      this.tip = tip;
      for (let f = 0; f < 2; f++) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.maps.f[f]);
        gl.uniform1f(this.pH.u.uF, f);
        const a = this.rng[f][this.done],
          b = this.rng[f][n];
        if (b > a) {
          gl.bindVertexArray(this.gH.v);
          gl.drawArrays(gl.TRIANGLES, a + (f ? this.base1 : 0), b - a);
        }
        if (part[f].length) {
          this.put(this.gP, part[f], 4);
          gl.bindVertexArray(this.gP.v);
          gl.drawArrays(gl.TRIANGLES, 0, this.gP.n);
        }
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.done = n;
      const w = [];
      if (tip) this.solid(w, cur, tip.f, 32);
      this.put(this.gQ, w, 8);
    }
    box() {
      return this.rawView || !this.job.fin ? this.job.stock : this.job.fin;
    }
    view(k) {
      const S = this.box(),
        c = this.cam;
      c.c = [(S.x0 + S.x1) / 2, (S.y0 + S.y1) / 2, S.t / 2];
      const V = {
        iso: [-0.5, 0.82],
        dessus: [0, 1.5707],
        dessous: [0, -1.5707],
        avant: [0, 0.12],
        droite: [Math.PI / 2, 0.12],
        gauche: [-Math.PI / 2, 0.12],
        arriere: [Math.PI, 0.12]
      }[k] || [-0.5, 0.82];
      if (k === 'iso' || !k) {
        V[0] = this.isoYaw || -0.5;
        if (Math.abs(V[0]) > 0.6) V[1] = 0.55;
      }
      c.yaw = V[0];
      c.pitch = V[1];
      this.fit();
      this.draw();
    }
    fit() {
      // recule jusqu'à ce que les 8 coins tiennent dans la vue
      const S = this.box();
      const c = this.cam;
      const asp = (this.cv.clientWidth || 1) / (this.cv.clientHeight || 1);
      const f = Math.tan(0.3);
      const cp = Math.cos(c.pitch);
      const dir = [Math.sin(c.yaw) * cp, -Math.cos(c.yaw) * cp, Math.sin(c.pitch)];
      const r = [Math.cos(c.yaw), Math.sin(c.yaw), 0];
      const u = [-Math.sin(c.yaw) * Math.sin(c.pitch), Math.cos(c.yaw) * Math.sin(c.pitch), cp];
      let d = 10;
      for (const x of [S.x0, S.x1])
        for (const y of [S.y0, S.y1])
          for (const z of [0, S.t]) {
            const p = [x - c.c[0], y - c.c[1], z - c.c[2]];
            const dt = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
            d = Math.max(
              d,
              dt(p, dir) + (1.14 * Math.abs(dt(p, r))) / (f * asp),
              dt(p, dir) + (1.32 * Math.abs(dt(p, u))) / f
            );
          }
      c.dist = d;
    }
    matrices() {
      const R = this.model();
      const c = { ...this.cam, dist: this.cam.dist * (1 + (this.follow ? 0 : 0.45 * this.swing)) };
      const cp = Math.cos(c.pitch);
      const e = [
        c.c[0] + c.dist * Math.sin(c.yaw) * cp,
        c.c[1] - c.dist * Math.cos(c.yaw) * cp,
        c.c[2] + c.dist * Math.sin(c.pitch)
      ];
      const up = [-Math.sin(c.yaw) * Math.sin(c.pitch), Math.cos(c.yaw) * Math.sin(c.pitch), cp];
      const S = this.job.stock;
      const sz = Math.hypot(S.x1 - S.x0, S.y1 - S.y0, S.t);
      const L = M4.look(e, c.c, up);
      const P = M4.persp(
        0.6,
        this.cv.width / this.cv.height,
        Math.max(c.dist * 0.04, c.dist - sz * 1.15),
        c.dist + sz * 1.3
      );
      const V0 = M4.mul(P, L.m);
      const VP = M4.mul(V0, R);
      const I = M4.inv(R);
      const eo = [0, 1, 2].map(i => I[i] * e[0] + I[4 + i] * e[1] + I[8 + i] * e[2] + I[12 + i]);
      return { VP, V0, R3: new Float32Array([R[0], R[1], R[2], R[4], R[5], R[6], R[8], R[9], R[10]]), e: eo, e0: e, L };
    }
    project(p, own) {
      const m = own ? this.last.VP : this.last.V0,
        w = m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15];
      return [
        (((m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12]) / w) * 0.5 + 0.5) * this.cv.clientWidth,
        (0.5 - ((m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13]) / w) * 0.5) * this.cv.clientHeight
      ];
    }
    draw() {
      if (this.raf || !this.job || this.lost) return;
      this.raf = requestAnimationFrame(() => {
        this.raf = 0;
        this.render();
      });
    }
    render() {
      const gl = this.gl,
        cv = this.cv;
      const dpr = Math.min(devicePixelRatio || 1, 2);
      const w = Math.max(2, Math.round(cv.clientWidth * dpr));
      const h = Math.max(2, Math.round(cv.clientHeight * dpr));
      if (cv.width !== w || cv.height !== h) {
        cv.width = w;
        cv.height = h;
      }
      if (this.follow) {
        const q = this.tipPos();
        if (q) {
          const w = this.world(q);
          this.cam.c = [w[0], w[1], this.job.stock.t / 2];
        }
      }
      const m = (this.last = this.matrices());
      const C = this.colors;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.clearColor(0, 0, 0, 0);
      this.drawWood(this.pM);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(this.pL.p);
      gl.uniformMatrix4fv(this.pL.u.uVP, false, m.VP);
      gl.uniform3fv(this.pL.u.uE, m.e);
      if (this.paths && this.gL.n) {
        gl.uniform1f(this.pL.u.uB, 0.2);
        gl.uniform1f(this.pL.u.uSel, this.sel);
        gl.uniform1f(this.pL.u.uAl, 0.75);
        gl.uniform3fv(this.pL.u.uC, C.line);
        gl.uniform3fv(this.pL.u.uC2, C.acc);
        gl.bindVertexArray(this.gL.v);
        gl.drawArrays(gl.LINES, 0, this.gL.n);
        gl.uniform1f(this.pL.u.uAl, 0.16);
        gl.depthMask(false);
        gl.depthFunc(gl.GREATER);
        gl.drawArrays(gl.LINES, 0, this.gL.n);
        gl.depthFunc(gl.LEQUAL);
        gl.depthMask(true);
      }
      if (this.low && this.gZ.n) {
        gl.uniform1f(this.pL.u.uB, 0);
        gl.uniform1f(this.pL.u.uSel, -1);
        gl.uniform1f(this.pL.u.uAl, 0.6);
        gl.uniform3fv(this.pL.u.uC, [0.85, 0.1, 0.08]);
        gl.depthFunc(gl.LESS);
        gl.bindVertexArray(this.gZ.v);
        gl.drawArrays(gl.TRIANGLES, 0, this.gZ.n);
        gl.depthFunc(gl.LEQUAL);
      }
      gl.disable(gl.DEPTH_TEST);
      gl.uniform1f(this.pL.u.uB, 0);
      gl.uniform1f(this.pL.u.uSel, -1);
      gl.uniform1f(this.pL.u.uAl, 1);
      gl.uniformMatrix4fv(this.pL.u.uVP, false, m.V0);
      gl.uniform3fv(this.pL.u.uE, m.e0);
      gl.bindVertexArray(this.gA.v);
      [
        [0.85, 0.12, 0.1],
        [0.05, 0.55, 0.2],
        [0.05, 0.3, 0.9]
      ].forEach((c, i) => {
        gl.uniform3fv(this.pL.u.uC, c);
        gl.drawArrays(gl.LINES, i * 2, 2);
      });
      if (this.hidden) this.drawHidden(gl, m.VP);
      if (this.showDiff && this.diff && this.diff.length) this.drawDiff(gl, m.VP);
      if (this.tip && this.tip.m.k !== 'drop' && this.tip.m.k !== 'loose' && this.tip.m.k !== 'flip')
        this.drawTool(gl, m.VP);
      gl.bindVertexArray(null);
      this.onChange(this);
    }
    /* Dessine le bois avec le programme donné : l'image, ou la sonde. */
    drawWood(pr) {
      const gl = this.gl;
      const { VP, R3 } = this.last;
      const S = this.job.stock;
      const B = this.box();
      const C = this.colors;
      const U = pr.u;
      gl.clearDepth(1);
      gl.enable(gl.DEPTH_TEST);
      gl.depthMask(true);
      gl.depthFunc(gl.LEQUAL);
      gl.disable(gl.BLEND);
      gl.disable(gl.CULL_FACE);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.useProgram(pr.p);
      [this.maps.t[0], this.maps.t[1], this.tKind].forEach((t, i) => {
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindTexture(gl.TEXTURE_2D, t);
      });
      gl.activeTexture(gl.TEXTURE0);
      gl.uniform1i(U.uTop, 0);
      gl.uniform1i(U.uBot, 1);
      gl.uniform1i(U.uKind, 2);
      gl.uniformMatrix4fv(U.uVP, false, VP);
      gl.uniformMatrix3fv(U.uR, false, R3);
      gl.uniform4f(U.uS, S.x0, S.y0, S.x1 - S.x0, S.y1 - S.y0);
      gl.uniform1f(U.uT, S.t);
      gl.uniform4f(U.uClip, B.x0, B.y0, B.x1, B.y1);
      gl.uniform1f(U.uSel, this.sel);
      gl.uniform1f(U.uTint, this.tint);
      gl.uniform1f(U.uPx, ((this.cam.dist * 0.619) / this.cv.height) * 1.1);
      gl.uniform3fv(U.uWood, C.wood);
      gl.uniform3fv(U.uCore, C.core);
      gl.uniform3fv(U.uAcc, C.acc);
      const K = this.cuts();
      gl.uniform1i(U.uN, K.length / 12);
      if (K.length) gl.uniform4fv(U.uK, K);
      this.shell();
      for (const [g, n] of [
        [this.gB, this.gB.n],
        [this.gF, this.wr[this.done]],
        [this.gQ, this.gQ.n]
      ])
        if (n) {
          gl.bindVertexArray(g.v);
          gl.drawArrays(gl.TRIANGLES, 0, n);
        }
    }
    cylinder(gl, U) {
      return (o, W, r, len, col) => {
        const A = Math.abs(W[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1];
        const X = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
        const V = X(W, A);
        const l = Math.hypot(...V);
        const Q = V.map(v => v / l);
        const R = X(Q, W);
        gl.uniform3fv(U.uP, o);
        gl.uniform3fv(U.uU, R);
        gl.uniform3fv(U.uV, Q);
        gl.uniform3fv(U.uW, W);
        gl.uniform2f(U.uD, r, len);
        gl.uniform3fv(U.uC, col);
        gl.drawArrays(gl.TRIANGLES, 0, this.gT.n);
      };
    }
    /* Écarts avec le dessin : zones et trous manquants, visibles à travers le bois. k = 0 manque, 1 en trop. */
    setDiff(list) {
      this.diff = list || [];
      const o = [];
      for (const d of this.diff)
        if (d.shape && d.shape.k === 'zone')
          for (const [a, b, c, e] of d.shape.runs)
            for (const [x, y] of [
              [a, b],
              [c, b],
              [c, e],
              [a, b],
              [c, e],
              [a, e]
            ])
              o.push(x, y, d.shape.z + (d.shape.low ? -0.4 : 0.4), d.shape.extra ? 1 : 0);
      this.put(this.gD, o, 4);
      this.draw();
    }
    drawDiff(gl, VP) {
      const U = this.pL.u;
      gl.disable(gl.DEPTH_TEST);
      if (this.gD.n) {
        gl.useProgram(this.pL.p);
        gl.uniformMatrix4fv(U.uVP, false, VP);
        gl.uniform3fv(U.uE, this.last.e);
        gl.uniform1f(U.uB, 0);
        gl.uniform1f(U.uAl, 0.62);
        gl.uniform1f(U.uSel, -1);
        gl.uniform3fv(U.uC, [0.88, 0.08, 0.06]);
        gl.bindVertexArray(this.gD.v);
        gl.drawArrays(gl.TRIANGLES, 0, this.gD.n);
      }
      const H = this.diff.filter(d => d.shape && d.shape.k === 'cyl');
      if (H.length) {
        const V = this.pT.u;
        gl.useProgram(this.pT.p);
        gl.uniformMatrix4fv(V.uVP, false, VP);
        gl.uniformMatrix3fv(V.uR, false, this.last.R3);
        gl.uniform1f(V.uA, 0.7);
        gl.bindVertexArray(this.gT.v);
        const cyl = this.cylinder(gl, V);
        for (const { shape: h } of H)
          cyl(
            h.a.map((v, i) => v - h.u[i] * 0.5),
            h.u,
            h.r,
            h.l + 1,
            [1, 0.1, 0.07]
          );
      }
      gl.enable(gl.DEPTH_TEST);
    }
    /* Perçages et rainures de chant vus à travers le bois. */
    drawHidden(gl, VP) {
      const U = this.pT.u,
        M = this.build.moves;
      gl.useProgram(this.pT.p);
      gl.uniformMatrix4fv(U.uVP, false, VP);
      gl.uniformMatrix3fv(U.uR, false, this.last.R3);
      gl.bindVertexArray(this.gT.v);
      gl.disable(gl.DEPTH_TEST);
      gl.uniform1f(U.uA, 0.42);
      const cyl = this.cylinder(gl, U);
      for (let i = 0; i <= this.done && i < M.length; i++) {
        const m = M[i];
        if (m.k !== 'cyl' && m.k !== 'slit') continue;
        const f = i < this.done ? 1 : this.tip && this.tip.m === m ? this.tip.f : 0;
        if (!f) continue;
        const l = Math.hypot(...m.b.map((v, q) => v - m.a[q])) * f;
        const col = m.op === this.sel ? this.colors.acc : [0.75, 0.16, 0.1];
        if (m.k === 'cyl') cyl(m.a, m.u, m.r, l, col);
        else {
          const c = Math.sqrt(Math.max(0, 2 * m.R * l - l * l));
          for (let q = -4; q <= 4; q++) {
            const x = (q / 4.5) * c,
              e = Math.sqrt(m.R * m.R - x * x) - (m.R - l);
            cyl(
              m.p.map((v, w) => v + [-m.u[1], m.u[0], 0][w] * x),
              m.u,
              m.h,
              Math.max(0.1, e),
              col
            );
          }
        }
      }
      gl.enable(gl.DEPTH_TEST);
    }
    /* Outil en cours : mèche, tête à charnière, fraise ou lame, au diamètre réel. Longueurs et porte-outil sont indicatifs. */
    drawTool(gl, VP) {
      const t = this.tip;
      const q = t.m;
      const T = this.job.stock.t;
      const op = this.job.ops[q.op];
      const kind = op.kind;
      const p = q.a.map((v, i) => v + (q.b[i] - v) * t.f);
      const up = q.face === 'bottom' ? -1 : 1;
      const C = this.colors.tool;
      const dark = C.map(v => v * 0.45);
      const U = this.pT.u;
      gl.enable(gl.DEPTH_TEST);
      gl.useProgram(this.pT.p);
      gl.uniformMatrix4fv(U.uVP, false, VP);
      gl.uniformMatrix3fv(U.uR, false, this.last.R3);
      gl.uniform1f(U.uA, 1);
      gl.bindVertexArray(this.gT.v);
      const cyl = this.cylinder(gl, U);
      if (op.geo[0] && op.geo[0].k === 'slit') {
        const h = op.geo[0].w;
        cyl([p[0], p[1], p[2] - h / 2], [0, 0, 1], q.r, h, C);
        cyl([p[0], p[1], p[2] + h / 2], [0, 0, 1], 14, 40, dark);
        return;
      } // disque Clamex
      if (op.geo[0] && op.geo[0].k === 'bevel') {
        // lame inclinée : ce qui porte la lame est toujours du côté haut
        const g = op.geo[0];
        const a = (g.tilt * Math.PI) / 180;
        const W = [g.h[0] * Math.cos(a), g.h[1] * Math.cos(a), Math.sin(a)];
        const Y = [-g.h[0] * Math.sin(a), -g.h[1] * Math.sin(a), Math.cos(a)];
        const R = op.blade || 125;
        const c = p.map((v, i) => v + Y[i] * R);
        const at = d => c.map((v, i) => v + W[i] * d);
        cyl(c, W, R, g.nb, C);
        cyl(at(g.nb), W, 24, 46, C);
        cyl(at(g.nb + 46), W, 45, 110, dark);
        return;
      }
      if (kind === 'rainure') {
        // lame de scie, axe horizontal
        const n = this.build.moves[op.cut];
        const l = Math.hypot(n.b[0] - n.a[0], n.b[1] - n.a[1]) || 1;
        const W = [-(n.b[1] - n.a[1]) / l, (n.b[0] - n.a[0]) / l, 0];
        const R = op.blade || 60;
        const c = [p[0] - W[0] * q.r, p[1] - W[1] * q.r, p[2] + up * R];
        cyl(c, W, R, q.r * 2, C);
        cyl(
          c.map((v, i) => v - W[i] * 14),
          W,
          14,
          q.r * 2 + 28,
          dark
        );
        return;
      }
      const W = q.u ? q.u.map(v => -v) : [0, 0, up];
      const at = d => p.map((v, i) => v + W[i] * d);
      const r = q.r;
      if (kind === 'percage' && r >= 10) {
        cyl(p, W, r, 10, C);
        cyl(at(10), W, 5, T + 18, C);
        cyl(at(T + 28), W, 12, 22, dark);
      } // tête à charnière
      else if (kind === 'percage' || kind === 'chant') {
        const L = Math.max(T, kind === 'chant' ? 40 : 0) + 18;
        cyl(p, W, r, L, C);
        cyl(at(L), W, Math.max(9, r + 2), 24, dark);
      } else {
        const L = T + 16;
        cyl(p, W, r, L, C);
        cyl(at(L), W, Math.max(18, r + 6), 26, dark);
      }
    }
    /* Sonde : plan, position et usinage exacts de chaque pixel autour du curseur, dans le repère de la pièce. */
    probe(x, y) {
      const gl = this.gl;
      const N = 33;
      if (this.lost || !this.job || !this.last) return [];
      if (!this.pQ) {
        if (!gl.getExtension('EXT_color_buffer_float')) return [];
        this.pQ = this.prog(VS_M, FS_M.replace('NCUT', String(this.nCut)).replace('\n', '\n#define SONDE\n'));
        this.fQ = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.fQ);
        for (let i = 0; i < 3; i++) {
          const t = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, t);
          gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, N, N);
          this.nearest();
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.TEXTURE_2D, t, 0);
        }
        const d = gl.createRenderbuffer();
        gl.bindRenderbuffer(gl.RENDERBUFFER, d);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, N, N);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, d);
        gl.drawBuffers([0, 1, 2].map(i => gl.COLOR_ATTACHMENT0 + i));
      }
      const r = this.cv.getBoundingClientRect();
      const k = this.cv.width / r.width;
      const cx = Math.floor((x - r.left) * k);
      const cy = Math.floor(this.cv.height - (y - r.top) * k);
      const h = N >> 1;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fQ);
      gl.viewport(h - cx, h - cy, this.cv.width, this.cv.height);
      gl.clearColor(0, 0, 0, 0);
      this.drawWood(this.pQ);
      const [A, B, C] = [0, 1, 2].map(i => {
        const a = new Float32Array(N * N * 4);
        gl.readBuffer(gl.COLOR_ATTACHMENT0 + i);
        gl.readPixels(0, 0, N, N, gl.RGBA, gl.FLOAT, a);
        return a;
      });
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.bindVertexArray(null);
      const out = [];
      for (let i = 0; i < N * N; i++) {
        const q = i * 4;
        if (!C[q + 1]) continue;
        out.push({
          n: [A[q], A[q + 1], A[q + 2]],
          d: A[q + 3],
          p: [B[q], B[q + 1], B[q + 2]],
          kind: B[q + 3],
          op: Math.round(C[q]),
          px: Math.hypot((i % N) - h, Math.floor(i / N) - h) / k
        });
      }
      return out.sort((a, b) => a.px - b.px);
    }
    /* Direction du regard sous le curseur, dans le repère de la pièce. */
    ray(x, y) {
      const r = this.cv.getBoundingClientRect();
      const I = M4.inv(this.last.VP);
      const a = ((x - r.left) / r.width) * 2 - 1;
      const b = 1 - ((y - r.top) / r.height) * 2;
      const at = z => {
        const q = [0, 1, 2, 3].map(i => I[i] * a + I[4 + i] * b + I[8 + i] * z + I[12 + i]);
        return q.slice(0, 3).map(v => v / q[3]);
      };
      const f = at(1).map((v, i) => v - this.last.e[i]);
      const l = Math.hypot(...f);
      return f.map(v => v / l);
    }
    /* Usinage sous le curseur, ou -1. */
    pick(x, y) {
      const h = this.probe(x, y)[0];
      return h && h.px < 1 ? h.op : -1;
    }
    /* Parois verticales laissées par les usinages déjà faits, et chants du panneau : [x1, y1, x2, y2, bas, haut, nx, ny, courbe, usinage]. */
    walls() {
      if (!this.wallList) {
        const w = this.solids;
        const L = (this.wallList = []);
        for (let i = 0, m = 0; i < w.length; i += 48) {
          while (this.wr[m + 1] * 8 <= i) m++;
          const k = w[i + 7];
          if (k < 1.5 || k > 2.5) {
            i -= 24; // fonds : un triangle à la fois
            continue;
          }
          const z = [w[i + 2], w[i + 10], w[i + 18]];
          L.push({
            a: [w[i], w[i + 1]],
            b: [w[i + 8], w[i + 9]],
            lo: Math.min(...z),
            hi: Math.max(...z),
            n: [w[i + 4], w[i + 5], 0],
            curved: k > 2.05,
            op: w[i + 3],
            move: m
          });
        }
      }
      if (!this.wallList.clean) {
        // Bout rond d'un trajet : seule la part que le trajet suivant ne recouvre pas existe vraiment
        const M = this.build.moves;
        const way = m => [m.b[0] - m.a[0], m.b[1] - m.a[1]];
        this.wallList = this.wallList.filter(w => {
          const m = M[w.move];
          const q = M[w.move + 1];
          if (!w.curved || m.k !== 'line' || !q || q.k !== 'line' || q.op !== m.op || q.skip) return true;
          const u = way(m);
          const v = way(q);
          if (Math.hypot(...v) < 1e-6) return true;
          const front = -(w.n[0] * u[0] + w.n[1] * u[1]);
          const back = -(w.n[0] * v[0] + w.n[1] * v[1]);
          if (Math.hypot(...u) < 1e-6) return back <= 0;
          return Math.abs(front) < 1e-4 * Math.hypot(...u) || (front > 0 && back < 0);
        });
        this.wallList.clean = true;
      }
      const { x0, y0, x1, y1 } = this.box();
      const side = (a, b, n) => ({ a, b, lo: 0, hi: this.job.stock.t, n, curved: false, op: -1, move: -1 });
      return [
        side([x0, y0], [x0, y1], [-1, 0, 0]),
        side([x1, y0], [x1, y1], [1, 0, 0]),
        side([x0, y0], [x1, y0], [0, -1, 0]),
        side([x0, y1], [x1, y1], [0, 1, 0]),
        ...this.wallList.filter(w => w.move < this.done),
        ...this.slants()
      ];
    }
    /* Les deux parois de chaque trait incliné, repérées par leur ligne du dessus. */
    slants() {
      const L = [];
      for (const m of this.build.moves.slice(0, this.done)) {
        if (m.k !== 'bevel') continue;
        const c = CNC.kerf(m, 1);
        const l = Math.hypot(1, m.tan);
        const n = [m.h[0] / l, m.h[1] / l, m.tan / l];
        for (const [s, g] of [
          [0, 1],
          [c.s1, -1]
        ]) {
          const a = [c.o[0] + c.h[0] * s, c.o[1] + c.h[1] * s];
          const b = [a[0] - c.h[1] * c.l, a[1] + c.h[0] * c.l];
          L.push({ a, b, lo: c.z, hi: this.job.stock.t, n: n.map(v => v * g), curved: false, op: m.op });
        }
      }
      return L;
    }
    /* Arc auquel appartient une facette de paroi courbe : centre, rayon et ouverture en degrés. */
    arc(w) {
      const M = this.build.moves;
      const m = M[w.move];
      if (!m || m.k !== 'line') return null;
      const way = [m.b[0] - m.a[0], m.b[1] - m.a[1]];
      const l = Math.hypot(...way);
      const side = l > 1e-6 && Math.abs(w.n[0] * way[0] + w.n[1] * way[1]) < 1e-4 * l;
      const kin = q => q && q.k === 'line' && !q.lead && q.op === m.op && q.round;
      const three = (p, q) => {
        const g = CNC.measureMath.circle([p.a[0], p.a[1], 0], [q.a[0], q.a[1], 0], [q.b[0], q.b[1], 0]);
        return g && { c: g.c, r: g.r };
      };
      const [prev, next] = [M[w.move - 1], M[w.move + 1]];
      if (!side && !(kin(m) && kin(next))) return { c: m.b.slice(0, 2), r: m.r, sweep: 0 }; // arrondi laissé par l'outil lui-même
      const T = [kin(prev) && three(prev, m), kin(next) && three(m, next)].filter(Boolean);
      if (!T.length) return null;
      // au raccord avec une droite, les deux voisins diffèrent : le vrai arc a le plus petit rayon
      const g = T.sort((a, b) => a.r - b.r)[0];
      const own = q => kin(q) && [q.a, q.b].every(p => Math.abs(Math.hypot(p[0] - g.c[0], p[1] - g.c[1]) - g.r) < 0.02);
      let sweep = 0;
      const turn = q => {
        const [a, b] = [q.a, q.b].map(p => Math.atan2(p[1] - g.c[1], p[0] - g.c[0]));
        return Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)));
      };
      let i = w.move;
      let j = w.move + 1;
      for (; own(M[i]); i--) sweep += turn(M[i]);
      for (; own(M[j]); j++) sweep += turn(M[j]);
      // arc entre deux droites tangentes : l'ouverture exacte est leur changement de direction
      const [p, q] = [M[i], M[j]];
      if (p && q && [p, q].every(k => k.k === 'line' && !k.lead && k.op === m.op)) {
        const [a, b] = [p, q].map(k => Math.atan2(k.b[1] - k.a[1], k.b[0] - k.a[0]));
        const exact = Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)));
        if (Math.abs(exact - sweep) < 0.1) sweep = exact;
      }
      if (sweep < 0.05) return null; // deux petits segments presque alignés
      // paroi vers l'extérieur du trajet, ou vers le centre
      const mid = [(w.a[0] + w.b[0]) / 2 - g.c[0], (w.a[1] + w.b[1]) / 2 - g.c[1]];
      const at = Math.hypot(...mid);
      // trajet décalé depuis le contour : ses sommets sont un peu plus loin que le rayon vrai
      const comp = this.job.ops[m.op].geo.some(k => k.comp);
      const tool = comp ? m.r / Math.cos(turn(T.length > 1 || kin(prev) ? m : next) / 2) : m.r;
      const r = Math.abs(at - g.r - m.r) < Math.abs(at - g.r + m.r) ? g.r + tool : g.r - tool;
      return { c: g.c.slice(0, 2), r: Math.abs(r), sweep: Math.min(360, (sweep * 180) / Math.PI) };
    }
    /* Épaisseur de bois traversée par la verticale du point p. */
    column(p) {
      const { wood } = this.matter(p, 1);
      const T = this.job.stock.t;
      const N = 4000;
      let n = 0;
      for (let i = 0; i < N; i++) if (wood([p[0], p[1], ((i + 0.5) * T) / N])) n++;
      return (n * T) / N;
    }
    /* Matière restante autour d'un point : renvoie une fonction (point) -> vrai s'il y a du bois. */
    matter(c, R) {
      const gl = this.gl;
      const S = this.job.stock;
      const B = this.box();
      const { w, h } = this.maps;
      const kx = w / (S.x1 - S.x0);
      const ky = h / (S.y1 - S.y0);
      const lim = (v, m) => Math.max(0, Math.min(m - 1, Math.floor(v)));
      const i0 = lim((c[0] - R - S.x0) * kx, w);
      const i1 = lim((c[0] + R - S.x0) * kx, w);
      const j0 = lim((c[1] - R - S.y0) * ky, h);
      const j1 = lim((c[1] + R - S.y0) * ky, h);
      const nx = i1 - i0 + 1;
      const ny = j1 - j0 + 1;
      const maps = this.maps.f.map(f => {
        const a = new Uint8Array(nx * ny * 4);
        gl.bindFramebuffer(gl.FRAMEBUFFER, f);
        gl.readPixels(i0, j0, nx, ny, gl.RGBA, gl.UNSIGNED_BYTE, a);
        return a;
      });
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      const K = this.cuts();
      const deep = (a, i) => (a[i] * 256 + a[i + 1]) / 65535;
      const cell = 1 / Math.min(kx, ky);
      const wood = p => {
        if (p[0] < B.x0 || p[0] > B.x1 || p[1] < B.y0 || p[1] > B.y1 || p[2] < 0 || p[2] > S.t) return false;
        const i = Math.max(i0, Math.min(i1, Math.floor((p[0] - S.x0) * kx))) - i0;
        const j = Math.max(j0, Math.min(j1, Math.floor((p[1] - S.y0) * ky))) - j0;
        const q = (j * nx + i) * 4;
        const t = deep(maps[0], q);
        const b = deep(maps[1], q);
        if ((t < 0.99999 && p[2] >= t * S.t) || (b < 0.99999 && p[2] <= (1 - b) * S.t)) return false;
        for (let i = 0; i < K.length; i += 12) {
          const x = p[0] - K[i];
          const y = p[1] - K[i + 1];
          const s = x * K[i + 2] + y * K[i + 3];
          const l = -x * K[i + 3] + y * K[i + 2];
          const g = S.t - p[2];
          if (s < K[i + 4] * g || s > K[i + 5] + K[i + 6] * g || l < 0 || l > K[i + 7]) continue;
          if (p[2] > K[i + 8] + K[i + 9] * (s - K[i + 10])) return false;
        }
        return true;
      };
      return { wood, cell };
    }
    controls() {
      const cv = this.cv,
        P = new Map();
      let mv = 0;
      const c = this.cam;
      const pan = (dx, dy) => {
        const L = this.last.L,
          k = (c.dist * 0.619) / cv.clientHeight;
        for (let i = 0; i < 3; i++) c.c[i] += (-L.r[i] * dx + L.u[i] * dy) * k;
      };
      const zoom = f => {
        c.dist = Math.max(15, Math.min(4e4, c.dist * f));
      };
      cv.addEventListener('contextmenu', e => e.preventDefault());
      cv.addEventListener('pointerdown', e => {
        cv.setPointerCapture(e.pointerId);
        P.set(e.pointerId, [e.clientX, e.clientY]);
        mv = 0;
      });
      cv.addEventListener('pointermove', e => {
        const o = P.get(e.pointerId);
        if (!this.job) return;
        if (!o) {
          if (this.onHover) this.onHover(e.clientX, e.clientY);
          return;
        }
        const dx = e.clientX - o[0],
          dy = e.clientY - o[1];
        mv += Math.abs(dx) + Math.abs(dy);
        if (P.size === 2) {
          const q = [...P.entries()].find(z => z[0] !== e.pointerId)[1];
          const a = Math.hypot(o[0] - q[0], o[1] - q[1]);
          const b = Math.hypot(e.clientX - q[0], e.clientY - q[1]);
          if (b > 5) zoom(a / b);
          pan(dx / 2, dy / 2);
        } else if (e.buttons & 6 || e.shiftKey) pan(dx, dy);
        else {
          c.yaw -= dx * 0.006;
          c.pitch = Math.max(-1.5707, Math.min(1.5707, c.pitch + dy * 0.006));
        }
        P.set(e.pointerId, [e.clientX, e.clientY]);
        this.draw();
      });
      const end = e => {
        if (P.delete(e.pointerId) && mv < 5 && e.type === 'pointerup' && e.button === 0 && this.job && this.onTap)
          this.onTap(e.clientX, e.clientY);
      };
      cv.addEventListener('pointerup', end);
      cv.addEventListener('pointercancel', end);
      cv.addEventListener(
        'wheel',
        e => {
          e.preventDefault();
          if (!this.job) return;
          zoom(Math.exp(Math.max(-60, Math.min(60, e.deltaY * (e.deltaMode ? 30 : 1))) * 0.0025));
          this.draw();
        },
        { passive: false }
      );
      cv.addEventListener('keydown', e => {
        const k = { ArrowLeft: [-0.1, 0], ArrowRight: [0.1, 0], ArrowUp: [0, 0.1], ArrowDown: [0, -0.1] }[e.key];
        if (k) {
          c.yaw += k[0];
          c.pitch = Math.max(-1.5707, Math.min(1.5707, c.pitch + k[1]));
        } else if (e.key === '+') zoom(0.85);
        else if (e.key === '-') zoom(1.18);
        else return;
        e.preventDefault();
        this.draw();
      });
    }
  };
})();
