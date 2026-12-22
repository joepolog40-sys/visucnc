/* VisuCNC — simulation : du programme aux mouvements d'outil, et volumes enlevés. */
(function (root) {
  'use strict';
  const CNC = root.CNC;
  const F = CNC.fr;

  /* ---------- Du job aux mouvements simulés + contrôles ----------
     tools : { 'numéro': diamètre }.  Mouvement : { op, k:'line'|'area'|'cyl', face:'top'|'bottom', a, b, r, poly, z0, dur } */
  /* params : { clé d'outil: { f: avance m/min, s: tr/min, l: longueur utile mm } }. Le fichier prime, puis la table, puis une estimation. */
  const FEED = { percage: 2.5, chant: 2.5, fraisage: 6, rainure: 8, poche: 4 };
  CNC.toolKey = op =>
    op.tool
      ? String(op.tool)
      : op.geo[0] && op.geo[0].k === 'slit'
        ? 'Disque Clamex Ø' + op.geo[0].dia
        : op.geo[0] && op.geo[0].dia > 0
          ? (op.kind === 'chant' ? 'Mèche de chant Ø' : 'Mèche Ø') + op.geo[0].dia
          : '';
  CNC.cutting = (op, params) => {
    const q = (params || {})[CNC.toolKey(op)] || {};
    const pick = (a, b, c) => (a > 0 ? [a, 'fichier'] : b > 0 ? [b, 'table'] : [c, 'estimé']);
    const f = pick(op.feed, q.f, FEED[op.kind] || 5),
      r = pick(op.rpm, q.s, 0);
    return { feed: f[0], feedSrc: f[1], rpm: r[0], rpmSrc: r[1], len: q.l > 0 ? q.l : 0 };
  };
  /* Plus gros diamètre possible d'après les angles intérieurs et la largeur des poches. */
  CNC.toolLimit = op => {
    let d = Infinity;
    op.geo.forEach(g => {
      if (g.k === 'path' && g.rin > 0) d = Math.min(d, 2 * g.rin);
      if (g.pocket) d = Math.min(d, g.pocket.l, g.pocket.b, g.pocket.rd > 0.5 ? 2 * g.pocket.rd : Infinity);
    });
    return d;
  };
  CNC.build = function (job, tools, params) {
    job.web = null;
    const lim = {};
    const limOf = op => {
      const k = op.tool;
      return k ? lim[k] : op.limit;
    };
    job.ops.forEach(o => {
      o.limit = CNC.toolLimit(o);
      if (o.tool && !o.off) lim[o.tool] = Math.min(lim[o.tool] || Infinity, o.limit);
    });
    const S = job.stock;
    const T = S.t;
    const moves = [];
    const checks = [];
    const unknown = new Set();
    const noDia = new Map();
    const say = (lvl, op, msg, p) => {
      const d = checks.find(c => c.op === op && c.base === msg);
      if (d) {
        d.n++;
        d.msg = msg + ' (×' + d.n + ')';
      } else checks.push({ lvl, op, msg, base: msg, n: 1, p });
    };
    job.notes.forEach(n => say(n.lvl || 'attention', n.op === undefined ? -1 : n.op, n.msg, n.p));
    const inside = (x, y, m) => x >= S.x0 - m && x <= S.x1 + m && y >= S.y0 - m && y <= S.y1 + m;
    // Trajets hors matière entre les usinages, au-dessus du panneau ou devant le chant
    const SAFE = 20;
    let head = null,
      pos = null;
    const go = (oi, u, p, r) => {
      // u = sens de travail de l'outil, p = point d'entrée
      const w = p.map((v, i) => v - u[i] * SAFE);
      const same = head && head[0] * u[0] + head[1] * u[1] + head[2] * u[2] > 0.99;
      const add = (a, b, dur, note) =>
        moves.push({ op: oi, k: 'move', u, face: u[2] > 0.5 ? 'bottom' : 'top', a, b, r, dur, lead: true, note });
      if (same && pos) {
        const l = Math.hypot(w[0] - pos[0], w[1] - pos[1], w[2] - pos[2]);
        if (l > 0.01) add(pos, w, 0.12 + l / 900, 'déplacement rapide');
      } else add(w, w, 0.35, "changement d'outil ou de face");
      add(w, p.slice(), 0.15, 'approche');
      head = u;
    };
    const back = (oi, u, p, r) => {
      const w = p.map((v, i) => (Math.abs(u[i]) > 0.5 ? 0 : v));
      for (let i = 0; i < 3; i++) if (Math.abs(u[i]) > 0.5) w[i] = back.top[i] - u[i] * SAFE;
      moves.push({
        op: oi,
        k: 'move',
        u,
        face: u[2] > 0.5 ? 'bottom' : 'top',
        a: p.slice(),
        b: w,
        r,
        dur: 0.15,
        lead: true,
        note: 'dégagement'
      });
      pos = w;
    };
    job.ops.forEach((op, oi) => {
      op.first = moves.length;
      const K = (op.cutting = CNC.cutting(op, params));
      const tm = (l, f) => Math.max(1e-3, (l * 0.06) / (f || K.feed));
      const DIP = Math.min(K.feed, 2);
      const diaOf = g => {
        if (g.dia > 0) return g.dia;
        const d = op.tool !== undefined && op.tool !== '' ? tools[op.tool] : 0;
        if (d > 0) return d;
        unknown.add(op.tool || '?');
        return 0;
      };
      let noTool = false;
      const Zm = z => (op.flip ? T - z : z);
      if (op.stop) {
        const f = job.fin || S,
          c = [(f.x0 + f.x1) / 2, (f.y0 + f.y1) / 2, T / 2];
        moves.push({
          op: oi,
          k: 'flip',
          turn: op.turn || '',
          c,
          u: [0, 0, -1],
          face: 'top',
          a: c,
          b: c,
          r: 0,
          dur: op.turn ? 3 : 1,
          note: op.turn ? "retournement par l'opérateur" : "intervention de l'opérateur"
        });
        head = pos = null;
      }
      if (!op.off)
        for (const g of op.geo) {
          if (g.k === 'hole') {
            let d = diaOf(g);
            if (!d) {
              noTool = true;
              d = 5;
            }
            const n = Math.hypot(...g.dir),
              u = g.dir.map(v => v / n),
              end = g.p.map((v, i) => v + u[i] * g.depth);
            g.d = d;
            if (Math.abs(u[2]) > 0.9999) {
              const top = u[2] < 0,
                zEnd = g.through ? (top ? -1 : T + 1) : end[2];
              const tag = op.geo.length > 1 ? 'trou ' + (op.geo.indexOf(g) + 1) + '/' + op.geo.length : 'perçage';
              back.top = g.p;
              go(oi, u, g.p, d / 2);
              moves.push({
                op: oi,
                k: 'line',
                face: top ? 'top' : 'bottom',
                a: [g.p[0], g.p[1], g.p[2]],
                b: [g.p[0], g.p[1], zEnd],
                r: d / 2,
                dur: Math.max(0.1, tm(g.depth)),
                note: tag
              });
              back(oi, u, [g.p[0], g.p[1], zEnd], d / 2);
              if (!inside(g.p[0], g.p[1], 0))
                say('erreur', oi, 'Perçage hors du panneau (X ' + F(g.p[0]) + ', Y ' + F(g.p[1]) + ')', g.p);
              else if (!inside(g.p[0], g.p[1], -d / 2))
                say('attention', oi, 'Perçage Ø' + F(d) + ' à cheval sur le bord du panneau', g.p);
              if (!g.through) {
                const rest = top ? end[2] : T - end[2];
                if (rest < -0.01) say('attention', oi, 'Descend ' + F(-rest) + ' mm au-delà du panneau');
                else if (rest > 0.01 && rest < 2)
                  say('attention', oi, 'Il ne reste que ' + F(rest) + ' mm sous le perçage', g.p);
              }
            } else {
              back.top = g.p;
              go(oi, u, g.p, d / 2);
              moves.push({
                op: oi,
                k: 'cyl',
                a: g.p.slice(),
                b: end,
                u,
                r: d / 2,
                dur: Math.max(0.1, tm(g.depth)),
                note: op.geo.length > 1 ? 'trou ' + (op.geo.indexOf(g) + 1) + '/' + op.geo.length : 'perçage'
              });
              {
                const w = g.p.map((v, i) => v - u[i] * SAFE);
                moves.push({ op: oi, k: 'move', u, a: end, b: w, r: d / 2, dur: 0.2, lead: true, note: 'dégagement' });
                pos = w;
              }
              if (Math.abs(u[2]) < 1e-4) {
                const lo = g.p[2] - d / 2,
                  hi = T - g.p[2] - d / 2;
                if (lo < -0.01 || hi < -0.01)
                  say(
                    'erreur',
                    oi,
                    'Le perçage de chant Ø' + F(d) + " déborde de l'épaisseur (Z " + F(g.p[2]) + ')',
                    g.p
                  );
                else if (Math.min(lo, hi) < 1.5)
                  say(
                    'attention',
                    oi,
                    'Seulement ' + F(Math.min(lo, hi)) + ' mm de matière au-dessus ou au-dessous du perçage de chant',
                    g.p
                  );
                if (!inside(end[0], end[1], 0.01))
                  say(
                    'attention',
                    oi,
                    'Le perçage de chant finit hors du panneau : vérifier le sens et la profondeur',
                    end
                  );
              }
            }
          } else if (g.k === 'bevel') {
            // lame inclinée, tête du côté haut
            const q = (g.tilt * Math.PI) / 180;
            const tan = Math.tan(q);
            const ax = [0, 0, -1];
            const tip = (p, z) => [p[0] + g.h[0] * (T - z) * tan, p[1] + g.h[1] * (T - z) * tan, z];
            g.d = g.nb;
            if (tools[op.tool] > 100) op.blade = tools[op.tool] / 2;
            for (const [z, note] of g.score > 0 && g.score < T - g.z
              ? [
                  [T - g.score, 'incision · prof. ' + F(g.score)],
                  [g.z, 'sciage incliné · Z ' + F(g.z)]
                ]
              : [[g.z, 'sciage incliné · Z ' + F(g.z)]]) {
              const A = tip(g.a, z),
                B2 = tip(g.b, z),
                up = [A[0], A[1], T + 10];
              back.top = up;
              go(oi, ax, up, g.nb / 2);
              moves.push({
                op: oi,
                k: 'line',
                face: 'top',
                skip: true,
                a: up,
                b: A,
                r: g.nb / 2,
                dur: tm(T + 10 - z, DIP),
                lead: true,
                note: 'plongée hors du bois'
              });
              moves.push({
                op: oi,
                k: 'bevel',
                face: 'top',
                a: A,
                b: B2,
                h: g.h,
                tan,
                w: g.nb * Math.cos(q),
                dz: g.nb * Math.sin(q),
                T,
                nb: g.nb,
                geo: g,
                r: g.nb / 2,
                dur: tm(Math.hypot(B2[0] - A[0], B2[1] - A[1])),
                note
              });
              back(oi, ax, B2, g.nb / 2);
            }
            // Le bois au-dessus du trait : chute libre au bord, ou coin entre deux coupes opposées
            {
              const m = moves.filter(x => x.k === 'bevel').pop();
              const o = CNC.kerf(m, 1);
              const side = p => (p[0] - o.o[0]) * g.h[0] + (p[1] - o.o[1]) * g.h[1];
              const S1 = S;
              let v = null,
                web = 0;
              if (
                Math.max(
                  ...[
                    [S1.x0, S1.y0],
                    [S1.x1, S1.y0],
                    [S1.x1, S1.y1],
                    [S1.x0, S1.y1]
                  ].map(side)
                ) <=
                tan * (T - g.z) + 0.01
              )
                v = { ...o, s1: 1e5, t1: 0, z: g.z, sl: 0 };
              else
                for (const n of moves) {
                  if (
                    n.k !== 'bevel' ||
                    n.geo === g ||
                    n.a[2] !== n.geo.z ||
                    n.h[0] * g.h[0] + n.h[1] * g.h[1] > -0.9999
                  )
                    continue;
                  const W = side(CNC.kerf(n, 1).o),
                    w = W - tan * (T - g.z) - n.tan * (T - n.geo.z) - m.w - n.w;
                  if (W > 0 && w < 2.5 && (!v || W < v.s1)) {
                    v = { ...o, s1: W, t1: -n.tan, z: Math.max(g.z + m.dz, n.geo.z + n.dz), sl: 0 };
                    web = w;
                  }
                }
              if (v && web > 0.05) {
                m.wedge = v;
                job.web = !job.web || web < job.web.w ? { w: web, op: oi } : job.web;
              } else if (v)
                moves.push({
                  op: oi,
                  k: 'loose',
                  face: 'top',
                  v,
                  a: pos.slice(),
                  b: pos.slice(),
                  u: ax,
                  r: g.nb / 2,
                  dur: 0.5,
                  lead: true,
                  note: 'la chute se détache'
                });
            }
            if (g.z < -0.01) say('attention', oi, 'Descend ' + F(-g.z) + ' mm au-delà du panneau');
            if (op.blade) {
              const need = Math.sqrt(Math.max(0, op.blade ** 2 - (op.blade - (T - g.z) / Math.cos(q)) ** 2));
              const S0 = job.fin || S;
              const o1 = p => Math.max(S0.x0 - p[0], p[0] - S0.x1, S0.y0 - p[1], p[1] - S0.y1);
              if (Math.min(o1(g.a), o1(g.b)) < need)
                say(
                  'attention',
                  oi,
                  'La lame plonge dans le bois : il faut partir au moins ' + F(need) + ' mm hors de la pièce',
                  [...g.a, T]
                );
            }
          } else if (g.k === 'slit') {
            // disque horizontal qui entre dans le chant
            const R = g.dia / 2;
            const u = g.dir;
            const at = e => g.p.map((v, i) => v + u[i] * e);
            g.d = g.dia;
            back.top = at(-R);
            go(oi, u, at(-R), R);
            moves.push({
              op: oi,
              k: 'slit',
              u,
              a: at(-R),
              b: at(g.depth - R),
              p: g.p,
              R,
              h: g.w / 2,
              r: R,
              dur: tm(g.depth),
              note: 'rainure Clamex'
            });
            const w = at(-R - SAFE);
            moves.push({
              op: oi,
              k: 'move',
              u,
              a: at(g.depth - R),
              b: w,
              r: R,
              dur: 0.2,
              lead: true,
              note: 'dégagement'
            });
            pos = w;
            if (g.p[2] - g.w / 2 < 1.5 || T - g.p[2] - g.w / 2 < 1.5)
              say('erreur', oi, "La rainure Clamex déborde presque de l'épaisseur du panneau", g.p);
          } else if (g.k === 'path') {
            let d = diaOf(g);
            if (!d) {
              noTool = true;
              d = limOf(op) < 1e3 ? limOf(op) : 10;
            }
            let pts = g.pts;
            g.d = d;
            if (g.comp) {
              const o = CNC.offset(pts, d / 2, g.comp);
              pts = o.pts;
              if (g.rin > 0 && d / 2 > g.rin + 0.02)
                say(
                  'erreur',
                  oi,
                  'Rayon intérieur de ' +
                    F(g.rin) +
                    ' mm : il faut une fraise de Ø' +
                    F(2 * g.rin) +
                    " au maximum, l'outil " +
                    (op.tool || '') +
                    ' fait Ø' +
                    F(d),
                  g.pts[g.rat || 0]
                );
              else if (o.bad && CNC.offset(g.pts, d / 2 - 0.05, g.comp).bad) {
                // Prolonge les deux bouts : si tout passe, seul un segment d'extrémité est trop court pour la correction de rayon
                const Q = g.pts;
                const n = Q.length;
                const far = (a, b) => {
                  const l = Math.hypot(a[0] - b[0], a[1] - b[1]) || 1;
                  return [a[0] + ((a[0] - b[0]) / l) * d, a[1] + ((a[1] - b[1]) / l) * d, a[2]];
                };
                const len = Math.min(
                  Math.hypot(Q[1][0] - Q[0][0], Q[1][1] - Q[0][1]),
                  Math.hypot(Q[n - 1][0] - Q[n - 2][0], Q[n - 1][1] - Q[n - 2][1])
                );
                if (
                  len < d / 2 &&
                  !CNC.offset([far(Q[0], Q[1]), ...Q.slice(1, -1), far(Q[n - 1], Q[n - 2])], d / 2 - 0.05, g.comp).bad
                )
                  say(
                    'attention',
                    oi,
                    'Segment de ' +
                      F(len) +
                      ' mm plus court que le rayon de la fraise Ø' +
                      F(d) +
                      ' après un angle intérieur. Fraise de Ø' +
                      F(2 * len) +
                      ' au maximum pour être tranquille',
                    Math.hypot(Q[1][0] - Q[0][0], Q[1][1] - Q[0][1]) === len ? Q[0] : Q[n - 1]
                  );
                else say('erreur', oi, "Un angle ou un passage intérieur est plus petit que l'outil Ø" + F(d));
              }
              if (g.lead) {
                // entrée et sortie par le côté de l'outil, hors de la pièce finie
                const R = d / 2 + 5;
                const n = pts.length;
                const U = (a, b) => {
                  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
                  return [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
                };
                const N = g.pts.length;
                const u = U(g.pts[0], g.pts[1]);
                const v = U(g.pts[N - 2], g.pts[N - 1]); // sens du contour programmé, pas du trajet décalé
                const arc = (p, w, m, dir) => {
                  const nx = -w[1] * g.comp,
                    ny = w[0] * g.comp,
                    o = [];
                  for (let k = 8; k > 0; k--) {
                    const q = (k * Math.PI) / 16;
                    const t = m === 'TAN' ? R * Math.sin(q) : 0;
                    const h = m === 'TAN' ? R * (1 - Math.cos(q)) : (R * k) / 8;
                    o.push([p[0] + nx * h + dir * w[0] * t, p[1] + ny * h + dir * w[1] * t, p[2]]);
                  }
                  return o;
                };
                const inn = /^(TAN|SEI)$/.test(g.lead.a) ? arc(pts[0], u, g.lead.a, -1) : [];
                const out = /^(TAN|SEI)$/.test(g.lead.e) ? arc(pts[n - 1], v, g.lead.e, 1).reverse() : [];
                g.leadIn = inn.length;
                g.leadOut = out.length;
                pts = [...inn, ...pts, ...out];
              }
            }
            let low = Infinity,
              touch = false;
            const face = g.face || 'top';
            const deep = z => (face === 'top' ? z : T - z);
            const ax = [0, 0, face === 'top' ? -1 : 1];
            const in0 = [pts[0][0], pts[0][1], face === 'top' ? Math.max(T, pts[0][2]) : Math.min(0, pts[0][2])];
            back.top = in0;
            go(oi, ax, in0, d / 2);
            moves.push({
              op: oi,
              k: 'line',
              face,
              a: in0,
              b: pts[0],
              r: d / 2,
              dur: tm(Math.abs(in0[2] - pts[0][2]), DIP),
              lead: true,
              note: 'plongée'
            });
            for (let i = 0; i < pts.length; i++) {
              low = Math.min(low, deep(pts[i][2]));
              if (inside(pts[i][0], pts[i][1], d / 2)) touch = true;
              if (i) {
                const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]);
                if (l > 1e-7)
                  moves.push({
                    op: oi,
                    k: 'line',
                    face,
                    a: pts[i - 1],
                    b: pts[i],
                    r: d / 2,
                    dur: tm(l),
                    note:
                      (i <= (g.leadIn || 0) ? 'entrée' : i >= pts.length - (g.leadOut || 0) ? 'sortie' : 'fraisage') +
                      ' · Z ' +
                      F(Zm(pts[i][2]))
                  });
                if (!touch && g.pts.length === 2) touch = CNC.crosses(pts[i - 1], pts[i], S);
              }
            }
            back(oi, ax, pts[pts.length - 1], d / 2);
            if (g.comp && face === 'top' && pts.every(p => p[2] <= 0.01))
              for (const w of CNC.waste(S, moves, pts, d, g.comp))
                moves.push({
                  op: oi,
                  k: 'drop',
                  face,
                  rects: w,
                  a: pos.slice(),
                  b: pos.slice(),
                  u: ax,
                  r: d / 2,
                  dur: 0.5,
                  lead: true,
                  note: 'la chute se détache'
                });
            if (!touch) say('attention', oi, 'Le trajet ne touche pas le panneau');
            if (low >= T - 0.001) say('info', oi, "L'outil reste au-dessus du panneau : aucune matière enlevée");
            if (low < -0.01)
              say(
                low < -5 ? 'attention' : 'info',
                oi,
                'Le fraisage descend ' + F(-low) + ' mm sous le panneau (martyr, ventouses ?)',
                pts.find(q => deep(q[2]) < low + 0.001)
              );
          } else if (g.k === 'area') {
            const c = [0, 0];
            g.poly.forEach(p => {
              c[0] += p[0] / g.poly.length;
              c[1] += p[1] / g.poly.length;
            });
            const face = g.face || 'top';
            const top = face === 'top' ? T : 0,
              ax = [0, 0, face === 'top' ? -1 : 1];
            let d = g.pocket ? diaOf(op.tool ? {} : g) : g.dia || 4;
            if (g.pocket && !d) {
              noTool = true;
              d = limOf(op) < 1e3 ? limOf(op) : Math.min(8, g.pocket.l, g.pocket.b);
            }
            if (g.pocket) g.d = d;
            const run = g.pocket && CNC.pocket({ ...g.pocket, top, up: face === 'bottom', zm: Zm }, d);
            if (run) {
              // poche : vrai parcours de fraise
              let at = null,
                pass = 0;
              back.top = [0, 0, top];
              for (const s of run) {
                const P = s.pts.map(p => [p[0], p[1], s.z]);
                if (!at) {
                  const e = [P[0][0], P[0][1], top];
                  go(oi, ax, e, d / 2);
                  at = e;
                }
                for (const p of P) {
                  const l = Math.hypot(p[0] - at[0], p[1] - at[1], p[2] - at[2]);
                  if (l < 1e-6) continue;
                  const up = s.pass !== pass && pass > 0 && Math.hypot(p[0] - at[0], p[1] - at[1]) > 0.01;
                  if (up) {
                    back(oi, ax, at, d / 2);
                    const e = [p[0], p[1], top];
                    go(oi, ax, e, d / 2);
                    at = e;
                  }
                  pass = s.pass;
                  const q = Math.hypot(p[0] - at[0], p[1] - at[1], p[2] - at[2]);
                  moves.push({
                    op: oi,
                    k: 'line',
                    face,
                    a: at,
                    b: p,
                    r: d / 2,
                    dur: tm(q, Math.abs(p[2] - at[2]) > 0.01 ? DIP : 0),
                    note: s.note
                  });
                  at = p;
                }
              }
              back(oi, ax, at, d / 2);
              if (g.pocket.rd < d / 2 - 0.01)
                say(
                  'info',
                  oi,
                  "Rayon d'angle " + F(g.pocket.rd) + " plus petit que la fraise : l'angle aura un rayon de " + F(d / 2)
                );
            } else if (g.slot) {
              // rainure : la lame avance d'un bout à l'autre
              const m0 = [(g.poly[0][0] + g.poly[3][0]) / 2, (g.poly[0][1] + g.poly[3][1]) / 2];
              const m1 = [(g.poly[1][0] + g.poly[2][0]) / 2, (g.poly[1][1] + g.poly[2][1]) / 2];
              const l = Math.hypot(m1[0] - m0[0], m1[1] - m0[1]);
              const full = face === 'top' ? T - g.z : g.z;
              const zs =
                g.score > 0 && g.score < full
                  ? [
                      [face === 'top' ? T - g.score : g.score, 'incision · prof. ' + F(g.score)],
                      [g.z, 'sciage · Z ' + F(Zm(g.z))]
                    ]
                  : [[g.z, 'sciage · Z ' + F(Zm(g.z))]];
              for (const [z, note] of zs) {
                const e = [m0[0], m0[1], top];
                back.top = e;
                go(oi, ax, e, d / 2);
                moves.push({
                  op: oi,
                  k: 'slot',
                  face,
                  poly: g.poly,
                  a: [m0[0], m0[1], z],
                  b: [m1[0], m1[1], z],
                  r: d / 2,
                  dur: tm(l),
                  note
                });
                back(oi, ax, [m1[0], m1[1], z], d / 2);
              }
            } else {
              if (g.pocket) say('erreur', oi, 'La fraise Ø' + F(d) + ' est trop grosse pour cette poche');
              moves.push({
                op: oi,
                k: 'area',
                face,
                poly: g.poly,
                a: [c[0], c[1], top],
                b: [c[0], c[1], g.z],
                r: d / 2,
                dur: 0.8
              });
            }
            const rest = face === 'top' ? g.z : T - g.z;
            if (rest < -0.01) say('attention', oi, 'Descend ' + F(-rest) + ' mm au-delà du panneau');
            if (!g.poly.some(p => inside(p[0], p[1], 0.01)) && !inside(c[0], c[1], 0))
              say('erreur', oi, 'Usinage hors du panneau');
          }
        }
      if (noTool) {
        const q = op.tool || '?',
          e = noDia.get(q);
        if (e) e.push(oi + 1);
        else noDia.set(q, [oi + 1]);
      }
      op.last = moves.length;
      op.cut = moves.findIndex((m, i) => i >= op.first && !m.lead);
    });
    noDia.forEach((l, q) => {
      const o = job.ops[l[0] - 1];
      const m = limOf(o);
      const d = F((o.geo[0] || {}).d || 0);
      const steps =
        ' (étape' + (l.length > 1 ? 's ' : ' ') + l.slice(0, 12).join(', ') + (l.length > 12 ? '…' : '') + ')';
      const g = o.geo[0] || {};
      const how =
        m < 1e3
          ? (g.pocket
              ? 'Angles de rayon ' + F(g.pocket.rd) + ' et largeur ' + F(Math.min(g.pocket.l, g.pocket.b)) + ' mm'
              : 'Angles intérieurs de rayon ' + F(m / 2)) +
            ' : fraise de Ø' +
            F(m) +
            ' au maximum. Ø' +
            d +
            ' utilisé'
          : 'Rien dans le fichier ne permet de le déduire : Ø' + d + ' utilisé au hasard';
      say(
        'attention',
        l[0] - 1,
        (q === '?' ? "Le programme ne donne pas d'outil. " : "Diamètre de l'outil " + q + ' inconnu, à saisir. ') +
          how +
          steps
      );
    });
    CNC.collide(job, moves, say, tools);
    let t = 0;
    moves.forEach(m => {
      m.t0 = t;
      t += m.dur;
      m.t1 = t;
    });
    job.ops.forEach(o => {
      o.t0 = o.cut >= 0 ? moves[o.cut].t0 : -1;
      o.time = o.last > o.first ? moves[o.last - 1].t1 - moves[o.first].t0 : 0;
    });
    const hand = moves.reduce((q, m) => q + (m.k === 'flip' ? m.dur : 0), 0);
    const rank = { erreur: 0, attention: 1, info: 2 };
    checks.sort((a, b) => rank[a.lvl] - rank[b.lvl] || a.op - b.op);
    return { moves, checks, total: t, cycle: t - hand, unknown: [...unknown] };
  };
  /* Instant où l'outil passe au plus près d'un point pendant une étape. */
  CNC.timeAt = function (build, op, p) {
    let best = op.t0,
      e = 1e9;
    if (!p) return best;
    for (let i = op.first; i < op.last; i++) {
      const m = build.moves[i];
      if (m.lead || m.k === 'drop' || m.k === 'flip') continue;
      const d = m.b.map((v, q) => v - m.a[q]);
      const l = d[0] * d[0] + d[1] * d[1] + d[2] * d[2];
      const f = l ? Math.max(0, Math.min(1, m.a.reduce((s, v, q) => s + (p[q] - v) * d[q], 0) / l)) : 0;
      const w = Math.hypot(...m.a.map((v, q) => (v + d[q] * f - p[q]) * (q === 2 && Math.abs(d[2]) < 0.01 ? 0.2 : 1)));
      if (w < e - 1e-6) {
        e = w;
        best = m.t0 + f * m.dur;
      }
    }
    return best;
  };
  /* Parcours d'une poche : du centre vers le bord, tour par tour, passe par passe. Le recouvrement est plafonné pour ne rien laisser dans les angles. */
  CNC.pocket = function (k, d) {
    const r = d / 2,
      hl = k.l / 2 - r,
      hb = k.b / 2 - r;
    if (hl < -0.01 || hb < -0.01) return null;
    const h = Math.max(0, Math.min(hl, hb));
    const ex = Math.max(0, hl) - h;
    const ey = Math.max(0, hb) - h;
    const step = Math.min(d * Math.min(1, Math.max(0.1, (k.xy || 80) / 100)), 1.4 * r);
    const n = Math.max(1, Math.ceil(h / step));
    const np = k.zt > 0 ? Math.max(1, Math.ceil(k.depth / k.zt - 1e-6)) : 1;
    const out = [];
    for (let q = 1; q <= np; q++) {
      const z = k.top + ((k.up ? 1 : -1) * k.depth * q) / np;
      for (let i = 0; i <= n; i++) {
        const w = (h * i) / n;
        const p =
          i === 0 || w < 0.01
            ? [
                [-ex, -ey],
                [ex, ey]
              ]
            : CNC.roundRect(0, 0, 2 * (ex + w), 2 * (ey + w), (Math.max(0, (k.rd || 0) - r) * i) / n, 0);
        if (i && w >= 0.01) {
          p.push(p[0].slice());
          if (!k.ccw) p.reverse();
        } else if (i) continue;
        out.push({
          z,
          pts: p.map(c => k.map(c[0], c[1])),
          note:
            (np > 1 ? 'passe ' + q + '/' + np + ' · ' : '') +
            (i ? 'tour ' + i + '/' + n : 'ouverture au centre') +
            ' · Z ' +
            Math.round((k.zm ? k.zm(z) : z) * 100) / 100,
          pass: q
        });
      }
    }
    return out;
  };
  /* Chutes détachées par un contour débouchant : petits morceaux isolés du côté de l'outil. Les grands (panneau de nesting) restent. */
  CNC.waste = function (S, moves, pts, d, side) {
    const W = S.x1 - S.x0,
      H = S.y1 - S.y0,
      c = Math.max(1, Math.max(W, H) / 1200);
    if (d < 3 * c) return [];
    const nx = Math.ceil(W / c);
    const ny = Math.ceil(H / c);
    const G = new Uint8Array(nx * ny);
    const X = i => S.x0 + (i + 0.5) * c;
    const Y = j => S.y0 + (j + 0.5) * c;
    for (const m of moves)
      if (m.k === 'line' && m.face === 'top' && Math.max(m.a[2], m.b[2]) <= 0.01) {
        const [ax, ay] = m.a,
          dx = m.b[0] - ax,
          dy = m.b[1] - ay,
          q = dx * dx + dy * dy,
          r = m.r;
        const i0 = Math.max(0, Math.floor((Math.min(ax, m.b[0]) - r - S.x0) / c));
        const i1 = Math.min(nx - 1, Math.ceil((Math.max(ax, m.b[0]) + r - S.x0) / c));
        const j0 = Math.max(0, Math.floor((Math.min(ay, m.b[1]) - r - S.y0) / c));
        const j1 = Math.min(ny - 1, Math.ceil((Math.max(ay, m.b[1]) + r - S.y0) / c));
        for (let j = j0; j <= j1; j++)
          for (let i = i0; i <= i1; i++) {
            const x = X(i) - ax,
              y = Y(j) - ay,
              t = q ? Math.max(0, Math.min(1, (x * dx + y * dy) / q)) : 0;
            if (Math.hypot(x - dx * t, y - dy * t) <= r) G[j * nx + i] = 1;
          }
      }
    for (const m of moves)
      if (m.k === 'drop')
        for (const r of m.rects)
          for (let j = Math.max(0, Math.round((r[1] - S.y0) / c)); j < Math.min(ny, Math.round((r[3] - S.y0) / c)); j++)
            for (
              let i = Math.max(0, Math.round((r[0] - S.x0) / c));
              i < Math.min(nx, Math.round((r[2] - S.x0) / c));
              i++
            )
              G[j * nx + i] = 1;
    const out = [],
      max = nx * ny * 0.2,
      st = [];
    for (let k = 1; k < pts.length; k++) {
      const a = pts[k - 1],
        b = pts[k],
        l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (l < 1e-6) continue;
      const o = side * (d / 2 + 1.5 * c),
        ux = (b[0] - a[0]) / l,
        uy = (b[1] - a[1]) / l;
      for (let q = 0; q <= l; q += Math.max(4 * c, l / 200)) {
        const i = Math.floor((a[0] + ux * q - uy * o - S.x0) / c);
        const j = Math.floor((a[1] + uy * q + ux * o - S.y0) / c);
        if (i < 0 || j < 0 || i >= nx || j >= ny || G[j * nx + i]) continue;
        const cells = [];
        st.push(j * nx + i);
        G[j * nx + i] = 2;
        while (st.length) {
          const n = st.pop(),
            x = n % nx;
          cells.push(n);
          if (x && !G[n - 1]) {
            G[n - 1] = 2;
            st.push(n - 1);
          }
          if (x < nx - 1 && !G[n + 1]) {
            G[n + 1] = 2;
            st.push(n + 1);
          }
          if (n >= nx && !G[n - nx]) {
            G[n - nx] = 2;
            st.push(n - nx);
          }
          if (n < nx * (ny - 1) && !G[n + nx]) {
            G[n + nx] = 2;
            st.push(n + nx);
          }
        }
        if (cells.length > max) continue;
        cells.sort((p, r) => p - r);
        const R = [];
        let s0 = cells[0],
          pr = s0;
        const put = () => {
          const y = Math.floor(s0 / nx);
          R.push([S.x0 + ((s0 % nx) - 1) * c, S.y0 + (y - 1) * c, S.x0 + ((pr % nx) + 2) * c, S.y0 + (y + 2) * c]);
        };
        for (let n = 1; n < cells.length; n++) {
          if (cells[n] !== pr + 1 || cells[n] % nx === 0) {
            put();
            s0 = cells[n];
          }
          pr = cells[n];
        }
        put();
        out.push(R);
      }
    }
    return out;
  };
  /* Volume d'un trait incliné, dans le plan de coupe : s depuis la paroi finie, entre t0·d et s1 + t1·d à la profondeur d, au-dessus de z + sl·(s − sf). */
  CNC.kerf = function (m, f) {
    const d = m.T - m.a[2];
    const l = Math.hypot(m.b[0] - m.a[0], m.b[1] - m.a[1]);
    const c = 1 / Math.hypot(1, m.tan);
    const rev = (m.b[1] - m.a[1]) * m.h[0] - (m.b[0] - m.a[0]) * m.h[1] < 0;
    const s = rev ? m.a.map((v, i) => v + (m.b[i] - v) * f) : m.a;
    return {
      o: [s[0] - m.h[0] * d * m.tan, s[1] - m.h[1] * d * m.tan],
      h: m.h,
      l: l * f,
      rev,
      t0: m.tan,
      s1: m.nb / c,
      t1: m.tan,
      z: m.a[2],
      sl: m.tan,
      sf: d * m.tan
    }; // l se compte toujours dans le sens [-h1, h0]
  };
  /* Surfaces laissées par une lame inclinée : la paroi, puis le bout du trait. f = part exécutée. Points [x, y, z]. */
  CNC.bevel = function (m, f) {
    const L = (p, q) => p.map((v, i) => v + (q[i] - v) * f);
    const b = L(m.a, m.b);
    const h = m.h;
    const w0 = p => [p[0] - h[0] * (m.T - p[2]) * m.tan, p[1] - h[1] * (m.T - p[2]) * m.tan, m.T];
    const w1 = p => [p[0] + h[0] * m.w, p[1] + h[1] * m.w, p[2] + m.dz];
    return [
      [w0(m.a), w0(b), b, m.a],
      [m.a, b, w1(b), w1(m.a)]
    ];
  };
  CNC.crosses = (a, b, S) => {
    for (let k = 0; k <= 40; k++) {
      const x = a[0] + ((b[0] - a[0]) * k) / 40,
        y = a[1] + ((b[1] - a[1]) * k) / 40;
      if (x >= S.x0 && x <= S.x1 && y >= S.y0 && y <= S.y1) return true;
    }
    return false;
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
