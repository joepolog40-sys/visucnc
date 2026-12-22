/* Connecteur SCM Maestro, scripts .xcs. Expérimental : le sens des axes sur les chants reste à valider. */
(function () {
  'use strict';
  function args(s) {
    // découpe les arguments en respectant guillemets et parenthèses
    const a = [];
    let d = 0,
      q = false,
      c = '';
    for (const ch of s) {
      if (ch === '"') q = !q;
      if (!q && ch === '(') d++;
      if (!q && ch === ')') d--;
      if (ch === ',' && !q && !d) {
        a.push(c.trim());
        c = '';
      } else c += ch;
    }
    if (c.trim()) a.push(c.trim());
    return a;
  }
  function parse(text) {
    const job = CNC.newJob();
    const note = (msg, op, lvl) => job.notes.push({ msg, op, lvl: lvl || 'attention' });
    const defs = {};
    const get = CNC.scope(defs);
    const at = CNC.lineAt(text);
    const ev = (v, d) => (v === undefined || v === '' ? d : CNC.evaluate(v, get));
    const str = v => (v || '').replace(/^"|"$/g, '');
    const clean = text.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '));
    let plane = 'Top',
      geo = null,
      S = null,
      edge = false;
    const geos = {};
    const st =
      /([A-Za-z_]\w*)\s*\(((?:"[^"]*"|\((?:"[^"]*"|[^()"])*\)|[^()"])*)\)\s*;|(?:(?:var|double|int|float)\s+)?([A-Za-z_]\w*)\s*=\s*([^;=]+);/g;
    if (/\b(for|while|if)\s*\(/.test(clean))
      note('Boucles ou conditions dans le script : elles ne sont pas exécutées', undefined, 'erreur');
    for (let m; (m = st.exec(clean)); ) {
      const line = at(m.index);
      if (m[3]) {
        defs[m[3]] = m[4].trim();
        continue;
      }
      const f = m[1],
        a = args(m[2]);
      const add = (name, kind) => {
        const op = { name, macro: f, line, end: at(m.index + m[0].length - 1), geo: [], tool: '', kind };
        job.ops.push(op);
        return op;
      };
      const pos = (x, y, z) => {
        const { x1: L, y1: B, t: T } = S;
        return {
          Top: [x, y, T - z],
          Bottom: [x, y, z],
          Left: [z, x, y],
          Right: [L - z, x, y],
          Front: [x, z, y],
          Back: [x, B - z, y]
        }[plane];
      };
      const dir = () =>
        ({
          Top: [0, 0, -1],
          Bottom: [0, 0, 1],
          Left: [1, 0, 0],
          Right: [-1, 0, 0],
          Front: [0, 1, 0],
          Back: [0, -1, 0]
        })[plane];
      try {
        if (f === 'CreateFinishedWorkpieceBox') {
          S = job.stock = { x0: 0, y0: 0, x1: ev(a[1]), y1: ev(a[2]), t: ev(a[3]) };
          job.title = str(a[0]);
        } else if (f === 'SelectWorkplane') plane = str(a[0]);
        else if (f === 'CreatePolyline') {
          geo = { pts: [[ev(a[1]), ev(a[2]), 0]], line };
          geos[str(a[0])] = geo;
        } else if (f === 'CreateSegment') {
          geo = {
            pts: [
              [ev(a[1]), ev(a[2]), 0],
              [ev(a[3]), ev(a[4]), 0]
            ],
            line
          };
          geos[str(a[0])] = geo;
        } else if (f === 'AddSegmentToPolyline' && geo) geo.pts.push([ev(a[0]), ev(a[1]), 0]);
        else if (f === 'ClosePolyline' && geo) geo.pts.push(geo.pts[0].slice());
        else if (f === 'AddArc2PointCenterToPolyline' && geo) {
          // xFin, yFin, xCentre, yCentre, sensHoraire
          const p = geo.pts[geo.pts.length - 1];
          const q = [ev(a[0]), ev(a[1]), 0];
          const c = [ev(a[2]), ev(a[3])];
          const cw = ev(a[4], 0);
          if (Math.abs(Math.hypot(p[0] - c[0], p[1] - c[1]) - Math.hypot(q[0] - c[0], q[1] - c[1])) > 0.05)
            geo.bad = 'arc incohérent';
          else geo.pts.push(...CNC.arc(p, q, c, !cw, true));
        } else if (
          /^(Add\w+ToPolyline|CreateCircle|CreateArc\w*|CreateText\w*|CreateEllipse|CreateRectangle)$/.test(f)
        ) {
          if (/^Create/.test(f)) geo = { pts: [], line };
          if (geo) geo.bad = f;
        } else if (f === 'CreateDrill') {
          const vert = plane === 'Top' || plane === 'Bottom';
          const op = add(vert ? 'Perçage vertical' : 'Perçage de chant', vert ? 'percage' : 'chant');
          if (!S) throw new Error('pièce non définie');
          if (!dir()) throw new Error('plan « ' + plane + ' »');
          op.tool = str(a[7]).replace(/^-1$/, '');
          op.sub = str(a[0]);
          op.geo.push({ k: 'hole', p: pos(ev(a[1]), ev(a[2]), 0), dir: dir(), depth: ev(a[3]), dia: ev(a[4], 0) });
          op.info = 'plan ' + plane + ', prof. ' + ev(a[3]);
          if (!vert && !edge) {
            edge = true;
            note('Usinages de chant : origine et sens des axes supposés, à comparer avec Maestro');
          }
        } else if (f === 'CreateRoughFinish') {
          const op = add('Fraisage de contour', 'fraisage');
          op.tool = str(a[4]).replace(/^-1$/, '');
          op.sub = str(a[0]);
          if (!S || !geo || geo.bad || geo.pts.length < 2)
            throw new Error(geo && geo.bad ? 'géométrie ' + geo.bad : 'aucune géométrie avant le fraisage');
          if (plane !== 'Top') throw new Error('fraisage sur le plan « ' + plane + ' »');
          const c = Math.round(ev(a[6], 0)),
            dp = ev(a[1]);
          op.extra = [geo.line, geo.line];
          op.geo.push({ k: 'path', pts: geo.pts.map(p => pos(p[0], p[1], dp)), comp: c === 1 ? 1 : c === 2 ? -1 : 0 });
          op.info = 'prof. ' + dp + (c ? ', correction ' + (c === 1 ? 'gauche' : 'droite') : '');
        } else if (
          /^Create(?!RawWorkpiece|FinishedWorkpiece)|^(SetMacro|CreateMacro|CreatePattern|CreateContourPocket)/.test(f)
        ) {
          add(f, 'autre').unsupported = true;
          note(f + ' non simulé', job.ops.length - 1, 'erreur');
        } else if (f === 'CreateRawWorkpiece') {
          const q = a.slice(1, 7).map(v => ev(v, 0));
          if (q.some(v => v)) note('Panneau brut avec surcotes : seule la pièce finie est affichée', undefined, 'info');
        }
      } catch (e) {
        const i = job.ops.length - 1;
        if (i >= 0 && job.ops[i].line === line) {
          job.ops[i].geo = [];
          job.ops[i].unsupported = true;
        }
        note(f + ' non simulé : ' + e.message, i >= 0 && job.ops[i].line === line ? i : undefined, 'erreur');
      }
    }
    if (!S || !(S.x1 > 0 && S.y1 > 0 && S.t > 0)) throw new Error('CreateFinishedWorkpieceBox introuvable.');
    return job;
  }
  CNC.register({
    id: 'scm',
    nom: 'SCM Maestro (XCS)',
    ext: ['xcs'],
    etat: 'Expérimental',
    parse,
    detect: (t, n) => (/CreateFinishedWorkpieceBox/.test(t) ? 1 : /\.xcs$/i.test(n) ? 0.3 : 0)
  });
})();
