/* Connecteur G-code ISO, fraisage 3 axes (plan XY). Le brut n'est pas dans le fichier : options { stock:{l,b,t}, zero:'dessus'|'dessous' }. */
(function () {
  'use strict';
  function parse(text, opt) {
    opt = opt || {};
    const job = CNC.newJob();
    const note = (msg, op, lvl) => job.notes.push({ msg, op, lvl: lvl || 'attention' });
    const lines = text.split(/\r\n|\r|\n/);
    let fr = 0;
    let sp = 0;
    let p = [0, 0, NaN];
    let abs = true;
    let k = 1;
    let g = 0;
    let tool = '';
    let cyc = null;
    let comp = 0;
    let absIJ = false;
    let R = 0;
    const segs = [];
    const seen = {};
    const once = (c, m, l) => {
      if (!seen[c]) {
        seen[c] = 1;
        note(m, undefined, l);
      }
    };
    job.toolHints = {};
    lines.forEach((raw, li) => {
      const cm = (raw.match(/\(([^)]*)\)|;(.*)$/) || []).slice(1).join(' ');
      const s = raw
        .replace(/\([^)]*\)/g, ' ')
        .replace(/;.*$/, '')
        .toUpperCase();
      const n = li + 1;
      if (/^\s*[%/:O]/.test(s)) return;
      if (/[#=\[]|\bGOTO\b|\bWHILE\b/.test(s)) {
        once('var', 'Variables ou boucles (ligne ' + n + ') : elles ne sont pas exécutées', 'erreur');
        return;
      }
      const w = {},
        G = [];
      for (const m of s.matchAll(/([A-Z])\s*([-+]?(?:\d+\.?\d*|\.\d+))/g)) {
        if (m[1] === 'G') G.push(+m[2]);
        else w[m[1]] = +m[2];
      }
      if (w.T !== undefined) tool = String(w.T);
      if (w.S > 0) sp = w.S;
      if (w.F > 0) fr = (w.F * k) / 1000;
      const hd = cm.match(/(?:\bD|Ø|DIA(?:M|METRE|METER)?)\s*[=:.]?\s*(\d+(?:[.,]\d+)?)/i);
      if (hd && tool) job.toolHints[tool] = parseFloat(hd[1].replace(',', '.'));
      let dwell = false;
      for (const c of G) {
        if (c === 0 || c === 1 || c === 2 || c === 3) {
          g = c;
          cyc = null;
        } else if (c === 20 || c === 70) k = 25.4;
        else if (c === 21 || c === 71) k = 1;
        else if (c === 90) abs = true;
        else if (c === 91) abs = false;
        else if (c === 90.1) absIJ = true;
        else if (c === 91.1) absIJ = false;
        else if (c === 80) cyc = null;
        else if (c === 81 || c === 82 || c === 83 || c === 73) cyc = { c };
        else if (c === 40) comp = 0;
        else if (c === 41 || c === 42) {
          comp = c === 41 ? 1 : -1;
          once(
            'g41',
            "G41/G42 : la correction de rayon de la commande n'est pas reproduite, le trajet programmé est affiché",
            'erreur'
          );
        } else if (c === 18 || c === 19) once('pl', 'Arcs hors du plan XY (G18/G19) non pris en charge', 'erreur');
        else if (c === 4 || c === 28 || c === 30 || c === 53 || c === 92) dwell = true;
        else if (c === 68 || c === 51 || c === 52)
          once('tr', 'Rotation, échelle ou décalage local (G' + c + ') non reproduit', 'erreur');
      }
      if (w.A !== undefined || w.B !== undefined || w.C !== undefined)
        once('ax', 'Axes rotatifs présents : seuls X, Y et Z sont simulés', 'erreur');
      if (dwell) return;
      const nx = (c, i) => (w[c] === undefined ? p[i] : abs ? w[c] * k : (isFinite(p[i]) ? p[i] : 0) + w[c] * k);
      if (cyc) {
        if (w.X === undefined && w.Y === undefined && w.Z === undefined) return;
        if (w.R !== undefined) R = w.R * k;
        if (w.Z !== undefined) cyc.z = w.Z * k;
        const q = [nx('X', 0), nx('Y', 1), p[2]];
        segs.push({ t: 'drill', p: [q[0], q[1], R], z: cyc.z, tool, n, fr, sp });
        p = q;
        return;
      }
      if (
        w.X === undefined &&
        w.Y === undefined &&
        w.Z === undefined &&
        !(g > 1 && (w.I !== undefined || w.J !== undefined))
      )
        return;
      const q = [nx('X', 0), nx('Y', 1), nx('Z', 2)];
      if (g < 2) segs.push({ t: g ? 'cut' : 'rapid', pts: [p, q], tool, n, comp, fr, sp });
      else {
        const ccw = g === 3;
        let c;
        if (w.R !== undefined) c = CNC.centerFromR(p, q, w.R * k, ccw, w.R < 0);
        else c = absIJ ? [(w.I || 0) * k, (w.J || 0) * k] : [p[0] + (w.I || 0) * k, p[1] + (w.J || 0) * k];
        if (!c) once('arc', 'Arc illisible à la ligne ' + n, 'erreur');
        else segs.push({ t: 'cut', pts: [p, ...CNC.arc(p, q, c, ccw, true)], tool, n, comp, fr, sp });
      }
      p = q;
    });
    // Emprise du brut : saisie par l'utilisateur, sinon déduite du trajet
    const bx = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    const grow = q => {
      for (let i = 0; i < 3; i++)
        if (isFinite(q[i])) {
          bx[i] = Math.min(bx[i], q[i]);
          bx[i + 3] = Math.max(bx[i + 3], q[i]);
        }
    };
    segs.forEach(s => {
      if (s.t === 'cut') s.pts.forEach(grow);
      if (s.t === 'drill') {
        grow([s.p[0], s.p[1], s.z]);
      }
    });
    if (!isFinite(bx[0])) throw new Error("Aucun mouvement d'usinage trouvé.");
    const zero = opt.zero || (bx[2] < -0.5 ? 'dessus' : 'dessous');
    const u = opt.stock || {};
    const T = u.t > 0 ? u.t : Math.max(1, Math.ceil(zero === 'dessus' ? -bx[2] : 19));
    const dz = zero === 'dessus' ? T : 0;
    const L = u.l > 0 ? u.l : 0,
      B = u.b > 0 ? u.b : 0,
      m = 10;
    job.stock = {
      x0: L ? 0 : Math.floor(bx[0] - m),
      y0: B ? 0 : Math.floor(bx[1] - m),
      x1: L || Math.ceil(bx[3] + m),
      y1: B || Math.ceil(bx[4] + m),
      t: T
    };
    job.needStock = !(L && B && u.t > 0);
    job.zero = zero;
    if (job.needStock)
      note('Le G-code ne contient pas les dimensions du panneau : elles sont estimées. À saisir dans « Outils »');
    let op = null,
      S = job.stock;
    const up = q => [q[0], q[1], (isFinite(q[2]) ? q[2] : 1e3) + dz];
    const inS = q => q[0] > S.x0 && q[0] < S.x1 && q[1] > S.y0 && q[1] < S.y1;
    const high = isFinite(p[2]);
    segs.forEach(s => {
      if (s.t === 'drill') {
        job.ops.push({
          name: 'Cycle de perçage',
          macro: 'G81-G83',
          line: s.n,
          end: s.n,
          tool: s.tool,
          feed: s.fr,
          rpm: s.sp,
          kind: 'percage',
          geo: [{ k: 'hole', p: [s.p[0], s.p[1], T], dir: [0, 0, -1], depth: T - (s.z + dz) }],
          info: 'fond Z ' + s.z
        });
        op = null;
        return;
      }
      const pts = s.pts.map(up);
      if (s.t === 'rapid') {
        op = null;
        if (!isFinite(s.pts[0][2]) || !isFinite(s.pts[1][2])) return;
        const flat = Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]) > 0.01;
        const z = Math.min(pts[0][2], pts[1][2]);
        if (z < T - 0.01 && (inS(pts[0]) || inS(pts[1])) && (flat || pts[1][2] < pts[0][2]))
          note(
            'Ligne ' +
              s.n +
              ' : déplacement rapide G0 dans la hauteur du panneau (Z ' +
              Math.round((z - dz) * 100) / 100 +
              ')',
            undefined,
            'erreur'
          );
        return;
      }
      if (!isFinite(s.pts[0][2]) && high) pts[0][2] = pts[pts.length - 1][2];
      if (op && op.tool === s.tool && op.rpm === s.sp) {
        op.geo[0].pts.push(...pts.slice(1));
        op.end = s.n;
        op.feed = Math.max(op.feed, s.fr);
      } else {
        op = {
          name: 'Fraisage',
          macro: 'G1/G2/G3',
          line: s.n,
          end: s.n,
          tool: s.tool,
          feed: s.fr,
          rpm: s.sp,
          kind: 'fraisage',
          geo: [{ k: 'path', pts, comp: 0 }]
        };
        job.ops.push(op);
      }
    });
    job.ops = job.ops.filter(o => o.kind !== 'fraisage' || o.geo[0].pts.some(q => q[2] < T + 50));
    job.ops.forEach(o => {
      if (o.kind === 'fraisage')
        o.info = 'fond Z ' + Math.round((o.geo[0].pts.reduce((a, q) => Math.min(a, q[2]), 1e9) - dz) * 100) / 100;
    });
    return job;
  }
  CNC.register({
    id: 'gcode',
    nom: 'G-code ISO',
    ext: ['nc', 'gcode', 'tap', 'cnc', 'iso', 'ngc', 'txt'],
    etat: 'Générique',
    parse,
    detect: (t, n) => {
      const c = (t.slice(0, 20000).match(/^\s*(?:N\d+\s*)?G0?[0-3]\b/gim) || []).length;
      return c > 2 ? 0.6 : /\.(nc|gcode|tap|iso|ngc)$/i.test(n) ? 0.3 : c ? 0.2 : 0;
    }
  });
})();
