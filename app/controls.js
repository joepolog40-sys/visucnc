/* VisuCNC — contrôles : collisions et erreurs entre usinages. */
(function (root) {
  'use strict';
  const CNC = root.CNC;
  const F = CNC.fr;

  /* ---------- Collisions et erreurs entre usinages ----------
     Géométrie seule : la position des ventouses, des butées et le volume du groupe ne sont pas dans le fichier. */
  CNC.collide = function (job, moves, say, tools) {
    const S = job.stock;
    const T = S.t;
    const V = [];
    const H = [];
    const A = [];
    const fin = job.fin || S;
    const ops = job.ops;
    const nm = i => "l'étape " + (i + 1);
    ops.forEach((o, oi) => {
      if (!o.off)
        o.geo.forEach(g => {
          if (g.k === 'hole') {
            const r = (g.d || g.dia) / 2;
            const l = Math.hypot(...g.dir);
            const u = g.dir.map(v => v / l);
            const e = g.p.map((v, i) => v + u[i] * g.depth);
            const sure = g.dia > 0 || tools[o.tool] > 0;
            if (Math.abs(u[2]) > 0.9999)
              V.push({
                oi,
                r,
                sure,
                x: g.p[0],
                y: g.p[1],
                up: u[2] < 0,
                lo: u[2] < 0 ? (g.through ? 0 : e[2]) : 0,
                hi: u[2] < 0 ? T : g.through ? T : e[2]
              });
            else if (Math.abs(u[2]) < 1e-4) H.push({ oi, r, sure, a: g.p, b: e, z: g.p[2] });
          } else if (g.k === 'slit') {
            const c = Math.sqrt(Math.max(0, g.dia * g.depth - g.depth * g.depth));
            const n = [-g.dir[1], g.dir[0]];
            const e = [g.p[0] + g.dir[0] * g.depth, g.p[1] + g.dir[1] * g.depth];
            A.push({
              oi,
              lo: g.p[2] - g.w / 2,
              hi: g.p[2] + g.w / 2,
              slot: true,
              poly: [
                [g.p[0] - n[0] * c, g.p[1] - n[1] * c],
                [g.p[0] + n[0] * c, g.p[1] + n[1] * c],
                [e[0] + n[0] * c, e[1] + n[1] * c],
                [e[0] - n[0] * c, e[1] - n[1] * c]
              ]
            });
          } else if (g.k === 'area')
            A.push({
              oi,
              poly: g.poly,
              lo: g.face === 'bottom' ? 0 : g.z,
              hi: g.face === 'bottom' ? g.z : T,
              slot: g.slot
            });
        });
    });
    const seg = (x, y, a, b) => {
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const q = dx * dx + dy * dy;
      const t = q ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / q)) : 0;
      return [Math.hypot(x - a[0] - dx * t, y - a[1] - dy * t), a[0] + dx * t, a[1] + dy * t];
    };
    const inP = (x, y, P) => {
      let c = false;
      for (let i = 0, j = P.length - 1; i < P.length; j = i++)
        if (P[i][1] > y !== P[j][1] > y && x < ((P[j][0] - P[i][0]) * (y - P[i][1])) / (P[j][1] - P[i][1]) + P[i][0])
          c = !c;
      return c;
    };
    const edge = (x, y, P) => {
      let d = 1e9;
      for (let i = 0; i < P.length; i++) d = Math.min(d, seg(x, y, P[i], P[(i + 1) % P.length])[0]);
      return d;
    };
    const half = (h, lo, hi) => {
      const dz = h.z < lo ? lo - h.z : h.z > hi ? h.z - hi : 0;
      return dz >= h.r ? -1 : Math.sqrt(h.r * h.r - dz * dz);
    }; // demi-largeur du trou de chant dans la tranche lo..hi
    if (V.length + H.length > 2500)
      say('info', -1, 'Plus de 2500 perçages : les croisements entre usinages ne sont pas contrôlés');
    else {
      H.forEach((h, i) => {
        V.forEach(v => {
          const w = half(h, v.lo, v.hi);
          if (w < 0) return;
          const [d, x, y] = seg(v.x, v.y, h.a, h.b);
          const gap = d - v.r - w;
          const op = Math.max(h.oi, v.oi);
          const ot = Math.min(h.oi, v.oi);
          const pr = h.sure && v.sure ? '' : ' (diamètre provisoire)';
          if (gap < -0.01)
            say(
              v.r >= 6 ? 'info' : 'erreur',
              op,
              'Croise ' +
                nm(ot) +
                ' : le perçage de chant et le perçage vertical se rejoignent dans la matière' +
                (v.r >= 6 ? " (normal pour une ferrure d'assemblage)" : '') +
                pr,
              [x, y, h.z]
            );
          else if (gap < 1)
            say('attention', op, 'Seulement ' + F(gap) + ' mm de matière avec ' + nm(ot) + pr, [x, y, h.z]);
        });
        A.forEach(g => {
          const w = half(h, g.lo, g.hi);
          if (w < 0) {
            const m = g.lo > h.z ? g.lo - h.z - h.r : h.z - h.r - g.hi;
            if (m < 1)
              for (let k = 0; k <= 20; k++) {
                const x = h.a[0] + ((h.b[0] - h.a[0]) * k) / 20,
                  y = h.a[1] + ((h.b[1] - h.a[1]) * k) / 20;
                if (inP(x, y, g.poly)) {
                  say(
                    'attention',
                    Math.max(h.oi, g.oi),
                    'Seulement ' +
                      F(m) +
                      ' mm de matière entre le perçage de chant et le fond de ' +
                      nm(Math.min(h.oi, g.oi)),
                    [x, y, g.lo]
                  );
                  break;
                }
              }
            return;
          }
          for (let k = 0; k <= 40; k++) {
            const x = h.a[0] + ((h.b[0] - h.a[0]) * k) / 40,
              y = h.a[1] + ((h.b[1] - h.a[1]) * k) / 40;
            if (inP(x, y, g.poly) || edge(x, y, g.poly) < w - 0.01) {
              say(
                'erreur',
                Math.max(h.oi, g.oi),
                'Croise ' +
                  nm(Math.min(h.oi, g.oi)) +
                  ' : le perçage de chant débouche dans la ' +
                  (g.slot ? 'rainure' : 'poche'),
                [x, y, h.z]
              );
              break;
            }
          }
        });
        for (let j = i + 1; j < H.length; j++) {
          const q = H[j];
          if (Math.abs(q.z - h.z) >= q.r + h.r) continue;
          let m = 1e9,
            at = null;
          for (let k = 0; k <= 30; k++) {
            const x = h.a[0] + ((h.b[0] - h.a[0]) * k) / 30;
            const y = h.a[1] + ((h.b[1] - h.a[1]) * k) / 30;
            const d = seg(x, y, q.a, q.b)[0];
            if (d < m) {
              m = d;
              at = [x, y, h.z];
            }
          }
          if (Math.hypot(m, q.z - h.z) < q.r + h.r - 0.01)
            say(
              'erreur',
              q.oi,
              'Croise ' +
                (q.oi === h.oi ? 'un autre trou de la même étape' : nm(h.oi)) +
                ' : deux perçages de chant se rejoignent',
              at
            );
        }
      });
      V.forEach((v, i) => {
        for (let j = i + 1; j < V.length; j++) {
          const q = V[j];
          const d = Math.hypot(v.x - q.x, v.y - q.y);
          const who = q.oi === v.oi ? 'un autre trou de la même étape' : nm(v.oi);
          if (d >= v.r + q.r - 0.01) continue;
          const at = [q.x, q.y, T];
          if (v.up === q.up) {
            if (d < 0.02 && Math.abs(v.r - q.r) < 0.01) say('attention', q.oi, 'Perçage en double avec ' + who, at);
            else if (d > 0.02) say('attention', q.oi, 'Chevauche ' + who + ' : la mèche risque de dévier', at);
          } else if (Math.min(v.hi, q.hi) > Math.max(v.lo, q.lo) + 0.01)
            say('erreur', q.oi, 'Rejoint ' + who + " depuis l'autre face : le panneau est percé de part en part", at);
        }
        A.forEach(g => {
          if (Math.min(v.hi, g.hi) <= Math.max(v.lo, g.lo) + 0.01) return;
          const e = edge(v.x, v.y, g.poly);
          if (e < v.r - 0.01)
            say(
              'attention',
              Math.max(v.oi, g.oi),
              'À cheval sur le bord de ' + nm(Math.min(v.oi, g.oi)) + " : l'outil risque de dévier",
              [v.x, v.y, T]
            );
        });
      });
    }
    // Calibrage : le brut doit être mis au format, et avant les perçages de chant
    if (job.fin && (S.x0 < fin.x0 - 0.01 || S.y0 < fin.y0 - 0.01 || S.x1 > fin.x1 + 0.01 || S.y1 > fin.y1 + 0.01)) {
      const cal = ops.findIndex(
        o =>
          !o.off &&
          ((o.assumed && o.geo[0].k === 'path') ||
            o.geo.some(g => {
              if (g.k !== 'path' || !g.pts.some(p => p[2] <= 0.01)) return false;
              const X = g.pts.map(p => p[0]),
                Y = g.pts.map(p => p[1]);
              return (
                Math.min(...X) <= fin.x0 + 1 &&
                Math.max(...X) >= fin.x1 - 1 &&
                Math.min(...Y) <= fin.y0 + 1 &&
                Math.max(...Y) >= fin.y1 - 1
              );
            }))
      );
      const side = ops.findIndex(o => !o.off && o.kind === 'chant');
      if (cal < 0) {
        if (!ops.some(o => o.missing))
          say('erreur', -1, 'Le brut est plus grand que la pièce finie, mais aucun usinage ne calibre le tour complet');
      } else {
        ops[cal].calib = [fin.x0 - S.x0, S.x1 - fin.x1, fin.y0 - S.y0, S.y1 - fin.y1].map(
          v => Math.round(v * 100) / 100
        );
        if (side >= 0 && side < cal)
          say(
            'erreur',
            side,
            'Perçage de chant avant le calibrage (étape ' + (cal + 1) + ') : le trou sera trop court après la coupe'
          );
      }
    }
    if (job.web)
      say(
        'attention',
        job.web.op,
        'Entre deux coupes inclinées, le coin de bois ne tient plus que par ' +
          F(job.web.w) +
          ' mm : il peut se détacher'
      );
    const use = {};
    let blind = false;
    ops.forEach((o, oi) => {
      if (o.off || !(o.last > o.first)) return;
      const K = o.cutting;
      const cuts = moves
        .slice(o.first, o.last)
        .filter(m => m.k === 'line' || m.k === 'slot' || m.k === 'cyl' || m.k === 'slit' || m.k === 'bevel');
      if (!cuts.length) return;
      const depth = Math.max(
        ...cuts.map(m =>
          m.k === 'cyl' || m.k === 'slit'
            ? Math.hypot(...m.b.map((v, i) => v - m.a[i]))
            : m.face === 'bottom'
              ? Math.max(m.a[2], m.b[2])
              : T - Math.min(m.a[2], m.b[2])
        )
      );
      o.depth = depth;
      o.holes = o.geo.filter(g => g.k === 'hole').length;
      {
        const g = o.geo[0],
          P = g.poly;
        if (P && g.slot && g.full && P) {
          const a = [(P[0][0] + P[3][0]) / 2, (P[0][1] + P[3][1]) / 2];
          const b = [(P[1][0] + P[2][0]) / 2, (P[1][1] + P[2][1]) / 2];
          const q = p => p[0] > fin.x0 + 1 && p[0] < fin.x1 - 1 && p[1] > fin.y0 + 1 && p[1] < fin.y1 - 1;
          if (q(a) || q(b))
            say(
              'info',
              oi,
              "Rainure arrêtée dans le panneau, à pleine profondeur jusqu'au bout : si l'outil est une lame ronde, elle entame le bois au-delà",
              [...(q(b) ? b : a), T]
            );
        }
      }
      if (o.kind !== 'rainure' && cuts[0].k !== 'slit') {
        if (!K.len) blind = true;
        else if (depth > K.len + 0.01)
          say(
            'erreur',
            oi,
            'COLLISION du porte-outil : il faut descendre de ' +
              F(depth) +
              " mm, l'outil n'a que " +
              F(K.len) +
              ' mm utiles',
            cuts[0].b
          );
        else if (depth > K.len - 3)
          say('attention', oi, 'Le porte-outil passe à ' + F(K.len - depth) + ' mm du panneau', cuts[0].b);
      }
      const g0 = o.geo[0],
        td = tools[o.tool];
      if (g0 && g0.dia > 0 && td > 0 && o.kind !== 'rainure' && Math.abs(g0.dia - td) > 0.05)
        say(
          'erreur',
          oi,
          'Le programme demande Ø' + F(g0.dia) + ", mais l'outil " + o.tool + ' fait Ø' + F(td) + ' dans la table'
        );
      if (o.kind === 'rainure' && tools[o.tool] > 100) o.blade = tools[o.tool] / 2;
      if (o.tool) {
        const c = o.kind === 'percage' || o.kind === 'chant' ? 'mèche' : o.kind === 'rainure' ? 'lame' : 'fraise';
        const q = use[o.tool];
        if (q && q[0] !== c)
          say('attention', oi, "L'outil " + o.tool + ' sert de ' + c + ' ici et de ' + q[0] + ' à ' + nm(q[1]));
        else use[o.tool] = [c, oi];
      }
      if (K.rpm > 0 && g0 && o.kind !== 'rainure') {
        const v = (Math.PI * (g0.d || g0.dia || 0) * K.rpm) / 6e4;
        if (v > 80)
          say(
            'attention',
            oi,
            'Vitesse de coupe de ' + Math.round(v) + " m/s : à comparer avec la limite gravée sur l'outil"
          );
      }
      if (K.feed > 25) say('attention', oi, 'Avance de ' + F(K.feed) + ' m/min : très élevée, à vérifier');
    });
    if (blind)
      say(
        'info',
        -1,
        "Longueur utile de certains outils inconnue : la collision du porte-outil n'est pas contrôlée pour eux. À saisir dans « Outils »"
      );
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
