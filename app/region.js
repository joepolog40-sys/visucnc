/* VisuCNC — aire et contour d'une face plane.
   La face est d'abord repérée sur une grille, puis chaque bord est recalé sur la paroi exacte qui le forme. */
(function () {
  'use strict';
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = a => a.map(v => v / Math.hypot(...a));
  const far = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const way = m => [m.b[0] - m.a[0], m.b[1] - m.a[1]];

  /* Cases reliées à (i, j) dans une grille de w × h, puis bords fermés [[x, y]…], face à gauche du parcours. */
  function trace(inside, i0, j0, w, h) {
    const seen = new Uint8Array(w * h); // 0 inconnu, 1 hors de la face, 2 dans la face, 3 déjà visité
    const state = (i, j) => {
      if (i < 0 || j < 0 || i >= w || j >= h) return 1;
      const k = j * w + i;
      return seen[k] || (seen[k] = inside(i, j) ? 2 : 1);
    };
    if (state(i0, j0) === 1) return null;
    seen[j0 * w + i0] = 3;
    const cells = [j0 * w + i0];
    const edges = new Map();
    const node = (x, y) => y * (w + 1) + x;
    const edge = (x1, y1, x2, y2) => {
      const k = node(x1, y1);
      if (!edges.has(k)) edges.set(k, []);
      edges.get(k).push([x1, y1, x2, y2]);
    };
    const visit = (i, j) => {
      const s = state(i, j);
      if (s === 2) {
        seen[j * w + i] = 3;
        cells.push(j * w + i);
      }
      return s > 1;
    };
    while (cells.length) {
      const k = cells.pop();
      const i = k % w;
      const j = (k - i) / w;
      if (!visit(i + 1, j)) edge(i + 1, j, i + 1, j + 1);
      if (!visit(i - 1, j)) edge(i, j + 1, i, j);
      if (!visit(i, j + 1)) edge(i + 1, j + 1, i, j + 1);
      if (!visit(i, j - 1)) edge(i, j, i + 1, j);
    }
    const loops = [];
    for (const list of edges.values())
      while (list.length) {
        let e = list.pop();
        const first = node(e[0], e[1]);
        const L = [];
        for (;;) {
          L.push([(e[0] + e[2]) / 2, (e[1] + e[3]) / 2]);
          const k = node(e[2], e[3]);
          const next = k !== first && edges.get(k);
          if (!next || !next.length) break;
          // deux cases en diagonale : tourner à gauche pour rester dans la même face
          const [x, y] = [e[2] - e[0], e[3] - e[1]];
          next.sort((a, b) => x * (a[3] - a[1]) - y * (a[2] - a[0]) - x * (b[3] - b[1]) + y * (b[2] - b[0]));
          e = next.pop();
        }
        loops.push(L);
      }
    return loops;
  }

  /* Face verticale prolongée par un arrondi tangent : tranches [de, à] qui appartiennent à l'arrondi. */
  function bends(viewer, F, skin, wood) {
    const M = viewer.build.moves;
    const L = [];
    for (const w of viewer.walls()) {
      const facing = dot(w.n, F.n);
      if (!w.curved || facing < 0.8 || facing > 0.99999) continue;
      const m = M[w.move];
      const q = M[w.move + 1];
      const run = way(m);
      const side = Math.abs(w.n[0] * run[0] + w.n[1] * run[1]) < 1e-4 * Math.hypot(...run);
      // bout d'outil : arrondi réel seulement entre deux trajets qui se suivent
      const joint = q && q.k === 'line' && q.op === m.op && Math.hypot(...run) > 1e-6 && Math.hypot(...way(q)) > 1e-6;
      if (!side && !joint) continue;
      const off = [w.a, w.b].map(p => p[0] * F.n[0] + p[1] * F.n[1] - F.d);
      if (Math.min(...off.map(Math.abs)) > 6 * skin) continue;
      const s = [w.a, w.b].map(p => p[0] * F.u[0] + p[1] * F.u[1]);
      const k = Math.abs(off[0]) > Math.abs(off[1]) ? 0 : 1; // bout le plus éloigné de la face
      L.push({ from: Math.min(...s), to: Math.max(...s), s: s[k], off: off[k], z: (w.lo + w.hi) / 2 });
    }
    L.sort((a, b) => a.from - b.from);
    const out = [];
    for (const k of L) {
      const g = out.at(-1);
      if (!g || k.from > g.to + 1) {
        out.push(k);
        continue;
      }
      g.to = Math.max(g.to, k.to);
      if (Math.abs(k.off) > Math.abs(g.off)) Object.assign(g, { s: k.s, off: k.off, z: k.z });
    }
    // une entrée ou une sortie d'outil en arc touche aussi la face, sans rien y changer
    return out
      .filter(g => {
        const q = [0, 1].map(i => F.u[i] * g.s + F.n[i] * (F.d + g.off / 2));
        return Math.abs(g.off) > skin && wood([...q, g.z]) === g.off > 0;
      })
      .map(g => [g.from, g.to]);
  }

  /* Bords exacts possibles : droites { n, d } avec leur étendue a-b si elle est connue, facettes d'arrondi, cercles. */
  function guides(viewer, F) {
    const L = [];
    const to2 = p => [dot(p, F.u), dot(p, F.v)];
    const line = (n, d, a, b, facet, late) => {
      const m = [dot(n, F.u), dot(n, F.v)]; // trace du plan n·p = d dans la face
      const l = Math.hypot(...m);
      if (l < 0.02) return;
      const g = { n: m.map(v => v / l), d: (d - F.d * dot(n, F.n)) / l, facet, late: !!late };
      if (a) {
        // paroi inclinée : ses bouts sont ramenés à la hauteur de la face
        [g.a, g.b] = [a, b].map(q => {
          const k = g.d - q[0] * g.n[0] - q[1] * g.n[1];
          return [q[0] + g.n[0] * k, q[1] + g.n[1] * k];
        });
      }
      L.push(g);
    };
    for (const w of viewer.walls()) {
      const d = w.n[0] * w.a[0] + w.n[1] * w.a[1] + w.n[2] * w.hi;
      if (F.flat) {
        const z = F.d * F.n[2];
        if (z >= w.lo - 0.02 && z <= w.hi + 0.02)
          line(w.n, d, to2([...w.a, 0]), to2([...w.b, 0]), w.curved, w.move === -1);
      } else if (!w.curved) {
        const [p, q] = [w.a, w.b].map(p => F.n[0] * p[0] + F.n[1] * p[1] + F.n[2] * w.hi - F.d);
        const touch = Math.min(Math.abs(p), Math.abs(q)) < 0.5 || p * q < 0;
        if (touch || Math.abs(F.n[2]) > 1e-6) line(w.n, d, null, null, false);
      }
    }
    if (F.flat) return L;
    const T = viewer.job.stock.t;
    const Z = new Set([0, T]);
    for (const m of viewer.build.moves.slice(0, viewer.done)) {
      if (m.k === 'line' || m.k === 'bevel') Z.add(m.b[2]);
      else if (m.k === 'area') Z.add(m.z);
      else if (m.k === 'cyl' && Math.abs(dot(m.u, F.n)) > 0.999 && Math.abs(dot(m.a, F.n) - F.d) < 0.5)
        L.push({ c: to2(m.a), r: m.r });
    }
    for (const z of Z) if (z >= 0 && z <= T) line([0, 0, 1], z, null, null, false);
    return L;
  }

  /* Recale un bord en escalier sur les guides. c : pas de la grille, deep : parois verticales orientées. Renvoie le polygone. */
  function fit(loop, G, c, deep) {
    const gap = (g, p) => {
      if (g.c) return Math.abs(far(p, g.c) - g.r);
      if (g.a) {
        const s = q => q[1] * g.n[0] - q[0] * g.n[1];
        const [k, a, b] = [s(p), s(g.a), s(g.b)];
        if (Math.max(Math.min(a, b) - k, k - Math.max(a, b)) > 0.5 * c) return Infinity;
      }
      return Math.abs(p[0] * g.n[0] + p[1] * g.n[1] - g.d);
    };
    const drop = (g, p) => {
      if (g.c) return p.map((v, i) => g.c[i] + ((v - g.c[i]) * g.r) / far(p, g.c));
      const k = g.d - p[0] * g.n[0] - p[1] * g.n[1];
      return [p[0] + g.n[0] * k, p[1] + g.n[1] * k];
    };
    // tronçons successifs posés sur le même guide
    let runs = [];
    let last = null;
    for (const p of loop) {
      // plusieurs coupes au même endroit : le vrai bord est celle qui va le plus loin dans le bois
      let g = null;
      let best = -Infinity;
      for (const q of G) {
        const d = gap(q, p);
        if (d > 1.2 * c) continue;
        const depth = deep && q.n ? p[0] * q.n[0] + p[1] * q.n[1] - q.d : -d;
        const score = depth + (q === last ? 0.2 * c : 0) - (q.late ? 10 * c : 0);
        if (score > best) {
          best = score;
          g = q;
        }
      }
      if (!runs.length || g !== last) runs.push({ g, P: [] });
      runs.at(-1).P.push(g ? drop(g, p) : p);
      last = g;
    }
    if (runs.length > 1 && runs[0].g === runs.at(-1).g) runs[0].P.unshift(...runs.pop().P);
    // deux droites voisines se coupent à l'angle exact
    const straight = r => r.g && r.g.n && !r.g.facet;
    const meet = (a, b, p) => {
      const k = a.n[0] * b.n[1] - a.n[1] * b.n[0];
      if (Math.abs(k) < 0.02) return null;
      const x = [(a.d * b.n[1] - b.d * a.n[1]) / k, (b.d * a.n[0] - a.d * b.n[0]) / k];
      return far(x, p) < 2 * c ? x : null;
    };
    const all = runs;
    runs = all.filter((r, i) => {
      if (r.P.length > 2 || (r.g && !straight(r)) || all.length < 4) return true;
      const [a, b] = [all.at(i - 1), all[(i + 1) % all.length]];
      return !(straight(a) && straight(b) && meet(a.g, b.g, r.P[0]));
    });
    const out = [];
    runs.forEach((r, i) => {
      const [a, b] = [runs.at(i - 1), runs[(i + 1) % runs.length]];
      if (straight(r) && runs.length > 1) {
        out.push((straight(a) && meet(a.g, r.g, r.P[0])) || r.P[0]);
        out.push((straight(b) && meet(r.g, b.g, r.P.at(-1))) || r.P.at(-1));
      } else for (const p of r.P) if (!out.length || far(p, out.at(-1)) > 3 * c) out.push(p); // un point tous les 3 pas
    });
    return out;
  }
  const next = (P, i) => P[(i + 1) % P.length];
  const area = P => P.reduce((s, p, i) => s + p[0] * next(P, i)[1] - p[1] * next(P, i)[0], 0) / 2;
  const length = P => P.reduce((s, p, i) => s + far(p, next(P, i)), 0);
  const box = P => [0, 1].map(k => P.reduce((m, q) => [Math.min(m[0], q[k]), Math.max(m[1], q[k])], [1e9, -1e9]));

  /* Mesure la face plane qui contient p, de normale n. Renvoie null si elle est introuvable. */
  CNC.region = function (viewer, p, n) {
    const flat = Math.abs(n[2]) > 0.999;
    const v = flat ? [0, 1, 0] : unit([-n[0] * n[2], -n[1] * n[2], n[0] ** 2 + n[1] ** 2]);
    const u = flat ? [1, 0, 0] : unit(cross(v, n));
    const F = { u, v, n, flat, d: dot(p, n) };
    const S = viewer.job.stock;
    const [lx, ly] = [S.x1 - S.x0, S.y1 - S.y0];
    const all = viewer.matter([(S.x0 + S.x1) / 2, (S.y0 + S.y1) / 2], lx + ly);
    const c = Math.max(all.cell, Math.sqrt((lx * ly) / 2.5e6));
    const skin = flat ? 0.05 : 1.2 * all.cell;
    const drills = flat ? [] : viewer.build.moves.slice(0, viewer.done).filter(m => m.k === 'cyl');
    const drilled = q =>
      drills.some(m => {
        const w = q.map((x, i) => x - m.a[i]);
        const s = dot(w, m.u);
        return s > -1 && s < Math.hypot(...m.b.map((x, i) => x - m.a[i])) && dot(w, w) - s * s < m.r * m.r;
      });
    const at = (s, t, k) => [0, 1, 2].map(i => u[i] * s + v[i] * t + n[i] * (F.d + k));
    // grille : le panneau entier vu dans le plan de la face, calée sur le point cliqué
    const span = k => {
      const L = [S.x0, S.x1].flatMap(x => [S.y0, S.y1].flatMap(y => [0, S.t].map(z => dot([x, y, z], k))));
      return [Math.min(...L), Math.max(...L)];
    };
    const [us, vs] = [span(u), span(v)];
    const [pu, pv] = [dot(p, u), dot(p, v)];
    const ci = Math.ceil((pu - us[0]) / c) + 1;
    const cj = Math.ceil((pv - vs[0]) / c) + 1;
    const round = Math.abs(n[2]) < 1e-6 ? bends(viewer, F, skin, all.wood) : [];
    const inside = (i, j) => {
      const [s, t] = [pu + (i - ci) * c, pv + (j - cj) * c];
      if (round.some(k => s > k[0] && s < k[1])) return false;
      const q = at(s, t, -skin);
      return all.wood(q) && !all.wood(at(s, t, skin)) && !drilled(q);
    };
    const size = [Math.ceil((us[1] - pu) / c), Math.ceil((vs[1] - pv) / c)];
    const loops = trace(inside, ci, cj, ci + size[0] + 2, cj + size[1] + 2);
    if (!loops) return null;
    const G = guides(viewer, F);
    for (const k of round) for (const d of k) G.push({ n: [1, 0], d, facet: false });
    // une face ne sort jamais du panneau
    const K = viewer.box();
    const corners = [K.x0, K.x1].flatMap(x => [K.y0, K.y1].flatMap(y => [0, S.t].map(z => [x, y, z])));
    const [ub, vb] = [u, v].map(k => {
      const L = corners.map(q => dot(q, k));
      return [Math.min(...L), Math.max(...L)];
    });
    const clamp = P => P.map(([s, t]) => [Math.max(ub[0], Math.min(ub[1], s)), Math.max(vb[0], Math.min(vb[1], t))]);
    const kept = loops
      .map(L => {
        const P = L.map(q => [pu + (q[0] - ci - 0.5) * c, pv + (q[1] - cj - 0.5) * c]);
        const B = box(P);
        const e = 3 * c + 1;
        const near = G.filter(
          g => !g.a || B.every((b, k) => Math.max(g.a[k], g.b[k]) > b[0] - e && Math.min(g.a[k], g.b[k]) < b[1] + e)
        );
        return clamp(fit(P, near, c, flat));
      })
      .filter(P => P.length > 2 && Math.abs(area(P)) > 4 * c * c)
      .sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)));
    if (!kept.length) return null;
    const B = box(kept[0]);
    return {
      value: kept.reduce((s, P) => s + area(P), 0),
      outer: length(kept[0]),
      inner: kept.slice(1).reduce((s, P) => s + length(P), 0),
      holes: kept.length - 1,
      size: B.map(b => b[1] - b[0]),
      flat,
      loops: kept.map(P => P.map(([s, t]) => at(s, t, 0)))
    };
  };
})();
