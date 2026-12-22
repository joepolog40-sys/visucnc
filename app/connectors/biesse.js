/* Connecteur Biesse CIX (bSolid / BiesseWorks). Expérimental : à valider avec de vrais fichiers. */
(function () {
  'use strict';
  function parse(text) {
    const job = CNC.newJob();
    const note = (msg, op, lvl) => job.notes.push({ msg, op, lvl: lvl || 'attention' });
    const M = [],
      main = {};
    let cur = null,
      inMain = false;
    text.split(/\r\n|\r|\n/).forEach((raw, i) => {
      const s = raw.trim(),
        n = i + 1;
      let m;
      if (/^BEGIN\s+MAINDATA/i.test(s)) {
        inMain = true;
        return;
      }
      if (/^END\s+MAINDATA/i.test(s)) {
        inMain = false;
        return;
      }
      if (/^BEGIN\s+MACRO/i.test(s)) {
        cur = { line: n, kv: {} };
        return;
      }
      if (/^END\s+MACRO/i.test(s)) {
        if (cur) {
          cur.end = n;
          M.push(cur);
        }
        cur = null;
        return;
      }
      if (inMain && (m = s.match(/^(\w+)\s*=\s*"?([^"]*)"?$/))) main[m[1].toUpperCase()] = m[2];
      if (!cur) return;
      if ((m = s.match(/^NAME\s*=\s*"?(\w+)/i))) cur.name = m[1].toUpperCase();
      else if ((m = s.match(/^PARAM\s*,\s*NAME\s*=\s*(\w+)\s*,\s*VALUE\s*=\s*"?([^"]*)"?/i)))
        cur.kv[m[1].toUpperCase()] = m[2];
    });
    const L = +main.LPX,
      B = +main.LPY,
      T = +main.LPZ;
    if (!(L > 0 && B > 0 && T > 0)) throw new Error('Dimensions LPX, LPY, LPZ introuvables.');
    job.stock = { x0: 0, y0: 0, x1: L, y1: B, t: T };
    const defs = {};
    const ext = { LPX: L, LPY: B, LPZ: T, RPNO: -1, RPX: 0, RPY: 1, RPXY: 2, RPCIR: 3, RPAL: 4, DIRCW: 1, DIRCCW: 2 };
    const get = CNC.scope(defs, ext);
    const ev = (v, d) => (v === undefined || v === '' ? d : CNC.evaluate(v, get));
    // Face + coin -> repère. p(x, y, z) avec z = profondeur depuis la face.
    const face = (side, crn) => {
      const right = crn === '3' || crn === '4',
        low = crn === '2' || crn === '3'; // 1 = arrière gauche, 2 = avant gauche
      const w = side === 1 || side === 3 ? B : L,
        h = side ? T : B;
      const u = x => (right ? w - x : x);
      const v = y => (low ? h - y : y); // v mesuré depuis l'arrière (dessus) ou le haut (chants)
      return {
        0: { p: (x, y, z) => [u(x), B - v(y), T - z], d: [0, 0, -1] },
        5: { p: (x, y, z) => [u(x), B - v(y), z], d: [0, 0, 1] },
        1: { p: (x, y, z) => [z, B - u(x), T - v(y)], d: [1, 0, 0] },
        2: { p: (x, y, z) => [u(x), z, T - v(y)], d: [0, 1, 0] },
        3: { p: (x, y, z) => [L - z, u(x), T - v(y)], d: [-1, 0, 0] },
        4: { p: (x, y, z) => [L - u(x), B - z, T - v(y)], d: [0, -1, 0] }
      }[side];
    };
    const geos = {};
    let open = null,
      warned = false;
    M.forEach(m => {
      const k = m.kv,
        n = m.name,
        crn = String(k.CRN || '1')
          .split(',')[0]
          .trim();
      const add = (name, kind, extra) => {
        const op = { name, macro: n, line: m.line, end: m.end, geo: [], tool: k.TNM || '', kind, ...extra };
        job.ops.push(op);
        return op;
      };
      try {
        const side = Math.round(ev(k.SIDE, 0));
        if ((crn === '3' || crn === '4') && !warned) {
          warned = true;
          note('Coins de référence 3 ou 4 utilisés : vérifier la position dans bSolid');
        }
        if (/^(BG|BV|BH|BO)$/.test(n)) {
          const f = face(side, crn);
          const op = add(
            side === 0 || side === 5 ? 'Perçage vertical' : 'Perçage de chant',
            side === 0 || side === 5 ? 'percage' : 'chant'
          );
          if (!f) throw new Error('face ' + side + ' personnalisée');
          const thr = !!ev(k.THR, 0);
          const dia = ev(k.DIA, 0);
          const dp = ev(k.DP, 0);
          const z = ev(k.Z, 0);
          const rt = Math.round(ev(k.RTY, -1));
          const c = Math.max(1, Math.round(ev(k.NRP, 1)));
          if (!dia && !op.tool) throw new Error('ni diamètre ni outil');
          if (rt > 2) throw new Error('répétition circulaire ou angulaire');
          for (let q = 0; q < (rt < 0 ? 1 : c); q++) {
            const x = ev(k.X, 0) + (rt === 0 || rt === 2 ? q * ev(k.DX, 0) : 0);
            const y = ev(k.Y, 0) + (rt === 1 || rt === 2 ? q * ev(k.DY, 0) : 0);
            op.geo.push({
              k: 'hole',
              p: f.p(x, y, 0),
              dir: f.d,
              depth: dp + z,
              dia,
              through: thr && (side === 0 || side === 5)
            });
          }
          op.info =
            'face ' +
            side +
            (thr ? ', débouchant' : ', prof. ' + (dp + z)) +
            (c > 1 && rt >= 0 ? ', ' + c + ' trous' : '');
        } else if (n === 'GEO' || n === 'ROUT') {
          open = { side, crn, pts: [], cur: null, m, dp: ev(k.DP, 0) };
          geos[k.ID] = open;
          if (n === 'ROUT') open.rout = m;
        } else if (n === 'START_POINT' && open) {
          open.cur = [ev(k.X, 0), ev(k.Y, 0), ev(k.Z, 0)];
          open.pts = [open.cur];
        } else if (n === 'LINE_EP' && open && open.cur) {
          const q = [ev(k.XE), ev(k.YE), ev(k.ZE, open.cur[2])];
          if (open.pts.length === 1 && k.ZS !== undefined) open.pts[0][2] = ev(k.ZS, 0);
          open.pts.push(q);
          open.cur = q;
        } else if (/^ARC_/.test(n) && open && open.cur) {
          const q = [ev(k.XE), ev(k.YE), ev(k.ZE, open.cur[2])];
          let ccw = Math.round(ev(k.DIR, 1)) === 2; // sens vu de dessus
          const f = face(0, open.crn),
            o0 = f.p(0, 0, 0),
            x1 = f.p(1, 0, 0),
            y1 = f.p(0, 1, 0);
          if ((x1[0] - o0[0]) * (y1[1] - o0[1]) < 0) ccw = !ccw;
          const c =
            k.XC !== undefined
              ? [ev(k.XC), ev(k.YC)]
              : k.R !== undefined
                ? CNC.centerFromR(open.cur, q, ev(k.R), ccw, false)
                : null;
          if (!c) {
            open.bad = n;
            return;
          }
          open.pts.push(...CNC.arc(open.cur, q, c, ccw, true));
          open.cur = q;
        } else if (n === 'ENDPATH') {
          if (open && open.rout) route(open.rout, open);
          open = null;
        } else if (n === 'ROUTG') {
          const g = geos[k.GID];
          if (!g) {
            add('Fraisage de contour', 'fraisage', { unsupported: true });
            note('Géométrie « ' + k.GID + ' » introuvable', job.ops.length - 1, 'erreur');
          } else route(m, g);
        } else if (n === 'CUT_X' || n === 'CUT_Y') {
          const op = add('Rainure / sciage', 'rainure');
          const f = face(0, crn);
          const th = ev(k.TH, 0) || ev(k.THK, 0) || 4;
          const x = ev(k.X, 0);
          const y = ev(k.Y, 0);
          const l = ev(k.L, 0);
          const crc = Math.round(ev(k.CRC, 0));
          if (!k.TH && !k.THK) note('Épaisseur de lame absente du fichier : 4 mm supposés', job.ops.length - 1);
          const a = f.p(x, y, 0);
          const b = n === 'CUT_X' ? f.p(x + l, y, 0) : f.p(x, y + l, 0);
          const d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
          const nx = -(b[1] - a[1]) / d;
          const ny = (b[0] - a[0]) / d;
          const s = crc === 2 ? 1 : crc === 1 ? -1 : 0;
          const lo = ((s - 1) * th) / 2;
          const hi = ((s + 1) * th) / 2;
          op.geo.push({
            k: 'area',
            z: T - ev(k.DP, 0) - ev(k.Z, 0),
            dia: th,
            slot: true,
            poly: [
              [a[0] + nx * lo, a[1] + ny * lo],
              [b[0] + nx * lo, b[1] + ny * lo],
              [b[0] + nx * hi, b[1] + ny * hi],
              [a[0] + nx * hi, a[1] + ny * hi]
            ]
          });
          op.info = 'prof. ' + ev(k.DP, 0);
        } else if (/^(PARAM|OFFSET|SHIFT|ISO|COMMENT|WFC|WFL)$/.test(n) || true) {
          if (n === 'SHIFT' || n === 'OFFSET' || n === 'ISO')
            note('Instruction ' + n + ' non reproduite : positions à vérifier', undefined, 'erreur');
          else if (!/^(PARAM|COMMENT|LABEL|START_POINT|LINE_EP)$/.test(n || '')) {
            add('Macro ' + n, 'autre', { unsupported: true });
            note('Macro ' + n + ' non simulée', job.ops.length - 1, 'erreur');
          }
        }
      } catch (e) {
        if (!job.ops.length || job.ops[job.ops.length - 1].line !== m.line) add('Macro ' + n, 'autre');
        const i = job.ops.length - 1;
        job.ops[i].geo = [];
        job.ops[i].unsupported = true;
        note(n + ' non simulé : ' + e.message, i, 'erreur');
      }
    });
    function route(m, g) {
      const k = m.kv;
      const op = {
        name: 'Fraisage de contour',
        macro: m.name,
        line: m.line,
        end: m.end,
        geo: [],
        tool: k.TNM || '',
        kind: 'fraisage',
        extra: [g.m.line, g.m.end]
      };
      const i = job.ops.push(op) - 1;
      if (g.side !== 0 || g.bad || g.pts.length < 2) {
        op.unsupported = true;
        note(
          'Fraisage non simulé : ' + (g.side ? 'face ' + g.side : g.bad ? 'arc ' + g.bad : 'contour vide'),
          i,
          'erreur'
        );
        return;
      }
      const f = face(0, g.crn);
      const thr = !!ev(k.THR, 0);
      const dp = ev(k.DP, 0) + ev(k.Z, 0) + (thr ? T : 0);
      const crc = Math.round(ev(k.CRC, 0));
      op.geo.push({
        k: 'path',
        pts: g.pts.map(p => f.p(p[0], p[1], dp + p[2])),
        comp: crc === 2 ? 1 : crc === 1 ? -1 : 0,
        dia: ev(k.DIA, 0)
      });
      op.info = 'prof. ' + dp + (crc ? ', correction ' + (crc === 2 ? 'gauche' : 'droite') : '');
    }
    return job;
  }
  CNC.register({
    id: 'biesse',
    nom: 'Biesse CIX (bSolid)',
    ext: ['cix'],
    etat: 'Expérimental',
    parse,
    detect: (t, n) => (/BEGIN\s+MAINDATA/i.test(t) && /LPX/i.test(t) ? 1 : /\.cix$/i.test(n) ? 0.3 : 0)
  });
})();
