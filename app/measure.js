/* VisuCNC — mesure rapide : entre deux points (angles, arêtes, centres de trous) ou entre deux plans.
   Les points accrochés sont calculés par intersection des plans exacts de la pièce, pas lus sur l'écran. */
(function () {
  'use strict';
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const add = (a, b, k) => a.map((v, i) => v + b[i] * k);
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const gap = (a, b) => a.map((v, i) => Math.abs(b[i] - v));
  const unit = a => {
    const l = Math.hypot(...a);
    return a.map(v => v / l);
  };
  const plane = (n, p) => ({ n, d: dot(n, p) });
  const same = (a, b) => dot(a.n, b.n) > 0.99999 && Math.abs(a.d - b.d) < 0.01;
  const opposite = (a, b) => dot(a.n, b.n) < -0.99999 && Math.abs(a.d + b.d) < 0.01;

  /* ---------- Calculs ---------- */
  /* Point commun à trois plans, ou null. */
  function corner(a, b, c) {
    const u = cross(b.n, c.n);
    const k = dot(a.n, u);
    if (Math.abs(k) < 1e-3) return null;
    const v = cross(c.n, a.n);
    const w = cross(a.n, b.n);
    return [0, 1, 2].map(i => (a.d * u[i] + b.d * v[i] + c.d * w[i]) / k);
  }
  /* Point de l'arête commune à deux plans le plus proche de p, et direction de l'arête. */
  function edge(a, b, p) {
    const c = cross(a.n, b.n);
    if (Math.hypot(...c) < 0.02) return null;
    const dir = unit(c);
    return { p: corner(a, b, plane(dir, p)), dir };
  }
  const between = {
    points(a, b) {
      return { kind: 'points', value: dist(a.p, b.p), delta: gap(a.p, b.p) };
    },
    planes(a, b) {
      const c = Math.min(1, Math.abs(dot(a.n, b.n)));
      const angle = (Math.acos(c) * 180) / Math.PI;
      if (angle > 0.05) return { kind: 'angle', value: angle, square: 90 - angle };
      const h = dot(a.n, b.p) - dot(a.n, a.p);
      const foot = add(a.p, a.n, h);
      return { kind: 'planes', value: Math.abs(h), foot, delta: gap(a.p, foot) };
    }
  };

  /* Une paroi courbe est faite de facettes : le point doit tomber sur la facette elle-même. */
  function on(w, p) {
    if (!w) return true;
    const ab = [w.b[0] - w.a[0], w.b[1] - w.a[1]];
    const l = Math.hypot(...ab);
    const t = ((p[0] - w.a[0]) * ab[0] + (p[1] - w.a[1]) * ab[1]) / l;
    return t > -0.02 && t < l + 0.02;
  }

  /* ---------- Accrochage ---------- */
  class Snap {
    constructor(viewer) {
      this.v = viewer;
    }
    /* Écart en pixels entre un point de la pièce et le curseur. */
    off(p, x, y) {
      const r = this.v.cv.getBoundingClientRect();
      const q = this.v.project(p, true);
      return Math.hypot(q[0] - (x - r.left), q[1] - (y - r.top));
    }
    /* Taille d'un pixel, en mm, à la distance du point p. */
    size(p) {
      return (dist(this.v.last.e, p) * 0.619) / this.v.cv.clientHeight;
    }
    /* Centre du trou sous le curseur. */
    hole(x, y, hit) {
      const V = this.v;
      const eye = V.last.e;
      const view = V.ray(x, y);
      let best = null;
      const M = V.build.moves;
      for (let i = 0; i < V.done; i++) {
        const m = M[i];
        const side = m.k === 'cyl';
        if (!side && !(m.k === 'line' && !m.lead && m.a[0] === m.b[0] && m.a[1] === m.b[1])) continue;
        const u = side ? m.u : [0, 0, m.b[2] < m.a[2] ? -1 : 1];
        let c = m.a;
        if (dot(view, u) < 0) {
          // vu depuis l'autre côté : seulement s'il traverse
          const T = V.job.stock.t;
          if (side || (u[2] < 0 ? m.b[2] > 0 : m.b[2] < T)) continue;
          c = [m.a[0], m.a[1], u[2] < 0 ? 0 : T];
        }
        const k = dot(view, u);
        if (Math.abs(k) < 0.05) continue;
        const f = dot(add(c, eye, -1), u) / k;
        const p = add(eye, view, f);
        if (dist(p, c) > m.r + 3 * this.size(c)) continue;
        if (hit && dist(eye, hit.p) < f - 0.5) continue; // le trou est caché par le bois devant
        const flush = hit && hit.kind < 2.5 && Math.abs(dot(add(hit.p, c, -1), u)) < 0.05;
        if (flush && dist(p, c) < 0.9 * m.r) continue; // du bois à la place du trou
        if (!best || f < best.f) best = { f, p: c.slice(), label: 'Centre', dia: 2 * m.r, op: m.op, type: 'center' };
      }
      return best;
    }
    /* Vrai si l'arête existe vraiment : ni bois plein, ni face plate autour du point. */
    real(m, p, dir) {
      const u = unit(Math.abs(dir[2]) > 0.7 ? cross(dir, [1, 0, 0]) : cross(dir, [0, 0, 1]));
      const v = cross(dir, u);
      const r = Math.max(1.8 * m.cell, 0.2);
      let n = 0;
      for (let i = 0; i < 24; i++) {
        const a = ((i + 0.5) * Math.PI) / 12;
        if (m.wood(add(add(p, u, r * Math.cos(a)), v, r * Math.sin(a)))) n++;
      }
      return n > 0 && n < 24 && Math.abs(n - 12) > 1;
    }
    /* Plans proches du curseur : ceux que l'on voit, et les parois vues par la tranche. */
    planes(hits, base, tol) {
      const L = [];
      const put = (q, extra) => {
        if (!L.some(o => same(o, q) || opposite(o, q))) L.push({ ...q, ...extra });
      };
      for (const h of hits) if (h.kind < 2.05 && dist(h.p, base.p) < 2 * tol) put({ n: h.n, d: h.d }, { op: h.op });
      const near = [];
      for (const w of this.v.walls()) {
        const ab = [w.b[0] - w.a[0], w.b[1] - w.a[1]];
        const l = ab[0] ** 2 + ab[1] ** 2;
        const t = Math.max(0, Math.min(1, ((base.p[0] - w.a[0]) * ab[0] + (base.p[1] - w.a[1]) * ab[1]) / (l || 1)));
        const d = Math.hypot(base.p[0] - w.a[0] - ab[0] * t, base.p[1] - w.a[1] - ab[1] * t);
        if (d < tol && base.p[2] > w.lo - tol && base.p[2] < w.hi + tol) near.push([d, w]);
      }
      near.sort((a, b) => a[0] - b[0]);
      for (const [, w] of near.slice(0, 60))
        if (L.length < 14) put(plane(w.n, [...w.a, w.hi]), { facet: w.curved ? w : null, op: w.op });
      for (const z of [0, this.v.job.stock.t])
        if (Math.abs(base.p[2] - z) < tol) put({ n: [0, 0, z ? 1 : -1], d: z }, { op: -1 });
      return L;
    }
    /* Arêtes et angles réels autour d'un point visible de la pièce. */
    around(x, y, hits, base, reach) {
      const tol = this.size(base.p) * reach * 1.6;
      const m = this.v.matter(base.p, 2.5 * tol + 3);
      const L = this.planes(hits, base, tol);
      const out = [];
      const near = p => p && dist(p, base.p) < 1.6 * tol && this.off(p, x, y) <= reach;
      for (let i = 0; i < L.length; i++)
        for (let j = i + 1; j < L.length; j++) {
          const [A, B] = [L[i], L[j]];
          if (A.facet && B.facet) continue;
          const e = edge(A, B, base.p);
          if (!e || !near(e.p) || !on(A.facet || B.facet, e.p)) continue;
          if (this.real(m, e.p, e.dir))
            out.push({ p: e.p, dir: e.dir, planes: [A, B], type: 'edge', label: 'Arête', op: Math.max(A.op, B.op) });
          if (A.facet || B.facet) continue;
          for (let k = j + 1; k < L.length; k++) {
            const C = L[k];
            if (C.facet) continue;
            const p = corner(A, B, C);
            if (!near(p)) continue;
            // un angle est le bout d'au moins deux arêtes réelles
            const step = Math.max(4 * m.cell, 0.6);
            const n = [
              [A, B],
              [A, C],
              [B, C]
            ].filter(([a, b]) => {
              const g = edge(a, b, p);
              return g && (this.real(m, add(p, g.dir, step), g.dir) || this.real(m, add(p, g.dir, -step), g.dir));
            }).length;
            if (n > 1) out.push({ p, type: 'corner', label: 'Angle', op: Math.max(A.op, B.op, C.op) });
          }
        }
      return out;
    }
    /* Arête ou angle le plus proche du curseur. Chaque surface visible autour du curseur sert de départ,
       car l'arête cherchée peut être bien devant le fond que l'on voit juste à côté. */
    features(x, y, hits, reach) {
      const seen = [];
      const out = [];
      for (const h of hits) {
        if (h.kind > 2.5 || seen.some(o => same(o, h))) continue;
        seen.push(h);
        out.push(...this.around(x, y, hits, h, reach));
        if (seen.length > 4) break;
      }
      const eye = this.v.last.e;
      const rank = { corner: 0, edge: 1 };
      for (const f of out) {
        f.off = this.off(f.p, x, y);
        f.far = dist(f.p, eye);
      }
      out.sort((a, b) => rank[a.type] - rank[b.type] || a.off - b.off);
      if (!out.length) return out;
      // plusieurs arêtes superposées à l'écran (vue de dessus) : la plus proche de l'œil d'abord
      const [first] = out;
      const at = this.v.project(first.p, true);
      const over = f => {
        const q = this.v.project(f.p, true);
        return f.type === first.type && Math.hypot(q[0] - at[0], q[1] - at[1]) < 2;
      };
      const top = out.filter(over).sort((a, b) => a.far - b.far)[0];
      return [top, ...out.filter(f => f !== top)];
    }
    point(x, y, reach) {
      const hits = this.v.probe(x, y).filter(h => h.px <= reach + 2);
      const front = hits[0] && hits[0].px < 1.5 ? hits[0] : null;
      const h = this.hole(x, y, front);
      if (h) return h;
      const f = this.features(x, y, hits, reach)[0];
      if (f) return f;
      return front && front.kind < 2.5 ? { p: front.p, type: 'free', label: 'Surface', op: front.op } : null;
    }
    plane(x, y, reach) {
      const hits = this.v.probe(x, y).filter(h => h.px <= reach + 2);
      const front = hits[0] && hits[0].px < 1.5 ? hits[0] : null;
      // face vue par la tranche : on la prend par son arête
      const thin = q => !q.facet && Math.abs(dot(q.n, unit(add(this.v.last.e, hits[0].p, -1)))) < 0.03;
      for (const f of this.features(x, y, hits, reach)) {
        const q = f.type === 'edge' && f.planes.find(thin);
        if (q) return { p: f.p, n: q.n, type: 'plane', label: 'Plan', op: q.op };
      }
      if (!front || front.kind > 2.5) return null;
      if (front.kind > 2.05) return { p: front.p, n: front.n, type: 'curved', label: 'Surface courbe', op: front.op };
      return { p: front.p, n: front.n, type: 'plane', label: 'Plan', op: front.op };
    }
  }

  /* ---------- Outil : clics, tracé et résultat ---------- */
  const sv = CNC.dom.svg;
  CNC.Measure = class {
    /* svg : calque au-dessus de la 3D. onChange : l'interface affiche this.hint et this.result. */
    constructor(viewer, svg, onChange) {
      this.v = viewer;
      this.svg = svg;
      this.onChange = onChange;
      this.snap = new Snap(viewer);
      this.on = false;
      this.mode = 'points';
      this.reset();
    }
    reset() {
      this.picks = [];
      this.hover = null;
      this.result = null;
      this.miss = '';
      this.paint();
      this.onChange(this);
    }
    setOn(on) {
      this.on = on;
      this.reset();
    }
    setMode(mode) {
      this.mode = mode;
      this.reset();
    }
    get hint() {
      if (this.miss) return this.miss;
      const n = this.picks.length;
      if (this.mode === 'points')
        return n === 1
          ? 'Cliquer le deuxième point'
          : n
            ? 'Cliquer pour une nouvelle mesure'
            : 'Cliquer un angle, une arête ou un trou';
      return n === 1
        ? 'Cliquer le deuxième plan'
        : n
          ? 'Cliquer pour une nouvelle mesure'
          : 'Cliquer une première face';
    }
    find(x, y, reach) {
      return this.mode === 'points' ? this.snap.point(x, y, reach) : this.snap.plane(x, y, reach);
    }
    move(x, y) {
      if (!this.on || this.wait) return;
      this.wait = requestAnimationFrame(() => {
        this.wait = 0;
        if (!this.on || !this.v.job) return;
        this.hover = this.find(x, y, 9);
        this.paint();
      });
    }
    leave() {
      this.hover = null;
      this.paint();
    }
    click(x, y, coarse) {
      const q = this.find(x, y, coarse ? 16 : 9);
      this.miss = !q
        ? 'Rien à cet endroit : viser la pièce'
        : q.type === 'curved'
          ? 'Surface courbe : choisir une face plane'
          : '';
      if (!this.miss) {
        if (this.picks.length > 1) this.picks = [];
        this.picks.push(q);
        this.result = this.picks.length === 2 ? between[this.mode](...this.picks) : null;
      }
      this.hover = null;
      this.paint();
      this.onChange(this);
    }
    /* Échap : retire le premier point, puis quitte. Renvoie faux quand il n'y a plus rien à retirer. */
    back() {
      if (!this.picks.length) return false;
      this.reset();
      return true;
    }
    at(p) {
      return this.v.project(p, true);
    }
    patch(q) {
      // petit disque posé sur la face choisie
      const u = unit(Math.abs(q.n[2]) > 0.7 ? cross(q.n, [1, 0, 0]) : cross(q.n, [0, 0, 1]));
      const w = cross(q.n, u);
      const r = this.snap.size(q.p) * 20;
      const P = Array.from({ length: 28 }, (_, i) => {
        const a = (i * Math.PI) / 14;
        return this.at(add(add(q.p, u, r * Math.cos(a)), w, r * Math.sin(a)));
      });
      return sv('polygon', { points: P.map(p => p.map(v => v.toFixed(1)).join(',')).join(' '), class: 'face' });
    }
    mark(q, cls) {
      const [x, y] = this.at(q.p);
      const g = sv('g', { class: cls });
      if (q.n && q.type === 'plane') g.append(this.patch(q));
      const shape = {
        corner: () => sv('rect', { x: x - 5, y: y - 5, width: 10, height: 10 }),
        edge: () => sv('path', { d: `M${x} ${y - 6}L${x + 6} ${y + 5}L${x - 6} ${y + 5}Z` }),
        center: () =>
          sv('path', {
            d: `M${x - 9} ${y}H${x + 9}M${x} ${y - 9}V${y + 9}M${x - 5} ${y}a5 5 0 1 0 10 0a5 5 0 1 0-10 0`
          }),
        free: () => sv('circle', { cx: x, cy: y, r: 3.5 }),
        plane: () => sv('circle', { cx: x, cy: y, r: 3 }),
        curved: () => sv('path', { d: `M${x - 5} ${y - 5}l10 10m0-10l-10 10` })
      }[q.type];
      g.append(shape());
      return g;
    }
    tag(x, y, text, cls) {
      const w = text.length * 7.4 + 16;
      const g = sv('g', { class: 'tag ' + cls });
      g.append(
        sv('rect', { x: x - w / 2, y: y - 12, width: w, height: 24, rx: 4 }),
        sv('text', { x, y: y + 4.5, 'text-anchor': 'middle', text })
      );
      return g;
    }
    /* Écarts X, Y, Z en marches d'escalier entre les deux points. Inutile si la mesure suit déjà un axe. */
    legs(a, b, delta) {
      if (delta.filter(v => v > 0.005).length < 2) return [];
      const L = [];
      let p = a;
      delta.forEach((v, i) => {
        const q = p.slice();
        q[i] = b[i];
        if (v > 0.005) L.push({ from: this.at(p), to: this.at(q), axis: 'XYZ'[i], value: v });
        p = q;
      });
      return L;
    }
    text(r) {
      return CNC.fr(r.value) + (r.kind === 'angle' ? '°' : ' mm');
    }
    /* Redessine le calque ; appelé à chaque image de la 3D. */
    paint() {
      const o = [];
      if (this.on && this.v.last && this.v.job) {
        const [a, b] = this.picks;
        if (this.result) {
          const p = this.at(a.p);
          const end = this.result.foot || b.p;
          const q = this.at(end);
          o.push(sv('line', { x1: p[0], y1: p[1], x2: q[0], y2: q[1], class: 'dim' }));
          if (this.result.foot) {
            const e = this.at(b.p);
            o.push(sv('line', { x1: q[0], y1: q[1], x2: e[0], y2: e[1], class: 'ext' }));
          }
          this.picks.forEach(k => o.push(this.mark(k, 'pick')));
          const legs = this.result.delta ? this.legs(a.p, end, this.result.delta) : [];
          const tags = [{ x: (p[0] + q[0]) / 2, y: (p[1] + q[1]) / 2, text: this.text(this.result), cls: 'value' }];
          for (const { from, to, axis, value } of legs) {
            o.unshift(sv('line', { x1: from[0], y1: from[1], x2: to[0], y2: to[1], class: 'leg ' + axis }));
            const text = axis + ' ' + CNC.fr(value) + ' mm';
            tags.push({ x: (from[0] + to[0]) / 2, y: (from[1] + to[1]) / 2, text, cls: 'leg ' + axis });
          }
          // cote trop petite à l'écran : étiquettes en colonne à droite, pour laisser voir les points
          if (legs.length && Math.hypot(q[0] - p[0], q[1] - p[1]) < 130) {
            const ends = [p, q, ...legs.map(k => k.to)];
            const x = Math.max(...ends.map(k => k[0])) + 68;
            const y = Math.min(...ends.map(k => k[1]));
            tags.forEach((t, i) => Object.assign(t, { x, y: y + 26 * i }));
          }
          // étiquettes décalées vers le bas tant qu'elles se recouvrent
          tags.forEach((t, i) => {
            const hit = k =>
              Math.abs(k.y - t.y) < 26 && Math.abs(k.x - t.x) < (k.text.length + t.text.length) * 3.7 + 18;
            for (let n = 0; n < 8 && tags.slice(0, i).some(hit); n++) t.y += 13;
          });
          tags.forEach(t => o.push(this.tag(t.x, t.y, t.text, t.cls)));
        } else if (a) o.push(this.mark(a, 'pick'));
        if (this.hover) {
          const h = this.hover;
          const [x, y] = this.at(h.p);
          if (a && !b) {
            const p = this.at(a.p);
            o.push(sv('line', { x1: p[0], y1: p[1], x2: x, y2: y, class: 'ext' }));
          }
          o.push(this.mark(h, 'hover'), this.tag(x, y - 26, h.label + (h.dia ? ' Ø' + CNC.fr(h.dia) : ''), 'name'));
        }
      }
      this.svg.replaceChildren(...o);
    }
  };
  CNC.measureMath = { corner, edge, plane, between };
})();
