/* Connecteur woodWOP (HOMAG / WEEKE), fichiers .mpr texte.
   Lu : pièce, variables et formules, repères, contours, perçages, fraisages, rainures, poches.
   Tout autre macro est signalé « non simulé », jamais ignoré en silence. */
(function () {
  'use strict';
  const F = CNC.frame,
    RAD = Math.PI / 180;
  const NAMES = {
    102: 'Perçage vertical',
    103: 'Perçage de chant',
    105: 'Fraisage de contour',
    109: 'Rainure / sciage',
    112: 'Poche',
    124: 'Sciage incliné',
    131: 'Perçage par-dessous',
    140: 'Fraisage vectoriel'
  };

  function blocks(text) {
    // découpe en blocs, chacun avec sa ligne et ses paires clé/valeur
    const out = [];
    let cur = null,
      sub = null;
    text.split(/\r\n|\r|\n/).forEach((raw, i) => {
      const s = raw.trim().replace(/^<([0-9]+)$/, (_, k) => '<' + k + ' ' + String.fromCharCode(92)),
        n = i + 1;
      let m; // PointLine écrit parfois <109 sans nom de macro
      if (!s) return;
      if ((m = s.match(/^\[(H|K|\d+)/i))) {
        cur = {
          t: m[1].toUpperCase() === 'H' ? 'head' : m[1].toUpperCase() === 'K' ? 'ko' : 'vars',
          line: n,
          kv: [],
          end: n
        };
        out.push(cur);
        sub = null;
        return;
      }
      if ((m = s.match(/^\](\d+)/))) {
        cur = { t: 'contour', id: +m[1], line: n, els: [], kv: [], end: n };
        out.push(cur);
        sub = null;
        return;
      }
      if ((m = s.match(/^<\s*(\d+)\s*\\([^\\]*)\\?/))) {
        if (+m[1] === 0 && cur && cur.t === 'ko' && !cur.kv.length) {
          cur.end = n;
          return;
        }
        cur = { t: +m[1] === 0 ? 'ko' : 'macro', id: +m[1], name: m[2].trim(), line: n, kv: [], end: n };
        out.push(cur);
        sub = null;
        return;
      }
      if (s === '!') {
        cur = null;
        return;
      }
      if (!cur) return;
      cur.end = n;
      if (cur.t === 'contour') {
        if ((m = s.match(/^\$E(\d+)/i))) {
          sub = { i: +m[1], type: '', kv: {}, line: n };
          cur.els.push(sub);
          return;
        }
        if (sub && !sub.type && (m = s.match(/^(KP|KL|KA|KR|KF|KSL|KSA)\b(?!\s*=)|^(K[A-Z]*)\s*$/i))) {
          sub.type = (m[1] || m[2]).toUpperCase();
          return;
        }
        if (sub && (m = s.match(/^([.\p{L}_][\p{L}\p{N}_]*)\s*=\s*(.*)$/u))) sub.kv[m[1]] = m[2].replace(/^"|"$/g, '');
        return;
      }
      if ((m = s.match(/^([^=\s"]+)\s*=\s*"?(.*?)"?\s*$/))) cur.kv.push([m[1], m[2]]);
    });
    return out;
  }
  const obj = kv => {
    const o = {};
    kv.forEach(([k, v]) => {
      if (!(k in o)) o[k] = v;
    });
    return o;
  };

  /* Composants (macro 139) : opt.components = { 'nom.mpr': texte }, ou fichiers ajoutés après le « ! » final. */
  function parse(text, opt) {
    opt = opt || {};
    const depth = opt.depth || 0,
      cutAt = text.search(/^!\s*$/m),
      tail = cutAt < 0 ? '' : text.slice(cutAt + 1);
    if (cutAt >= 0) text = text.slice(0, cutAt + 1);
    const lib = {};
    for (const k in opt.components || {}) lib[k.toLowerCase()] = opt.components[k];
    const inner = tail
      .split(/^!\s*$/m)
      .map(t => t.slice(Math.max(0, t.search(/^\[H/m))))
      .filter(t => /^\[H/.test(t));
    const B = blocks(text);
    const job = CNC.newJob();
    const defs = {};
    const note = (msg, op, lvl) => job.notes.push({ msg, op, lvl: lvl || 'attention' });
    B.filter(b => b.t === 'vars').forEach(b =>
      b.kv.forEach(([k, v]) => {
        if (k !== 'KM') defs[k] = v;
      })
    );
    for (const k in opt.vars || {}) {
      const n = k in defs ? k : Object.keys(defs).find(d => d.toUpperCase() === k.toUpperCase());
      if (n) defs[n] = String(opt.vars[k]);
    }
    const head = obj((B.find(b => b.t === 'head') || { kv: [] }).kv);
    const wb = B.find(b => b.t === 'macro' && b.id === 100),
      W = wb ? obj(wb.kv) : {};
    const extra = { _BSX: +head._BSX, _BSY: +head._BSY, _BSZ: +head._BSZ };
    for (const k in extra) if (!isFinite(extra[k])) delete extra[k];
    const get = CNC.scope(defs, extra);
    const ev = (v, d) => (v === undefined || v === '' ? d : CNC.evaluate(v, get));
    const L = ev(W.LA, extra._BSX),
      Br = ev(W.BR, extra._BSY),
      T = ev(W.DI, extra._BSZ);
    if (!(L > 0 && Br > 0 && T > 0)) throw new Error('Dimensions de la pièce introuvables (macro WerkStck).');
    Object.assign(extra, { L, B: Br, D: T, LA: L, BR: Br, DI: T });
    const fx = ev(W.FNX, 0);
    const fy = ev(W.FNY, 0);
    const ax = fx > 0 ? ev(W.AX, 0) : 0;
    const ay = fy > 0 ? ev(W.AY, 0) : 0;
    const rl = ev(W.RL, 0) || +head._RX || (ax > fx ? L + ax : 0);
    const rb = ev(W.RB, 0) || +head._RY || (ay > fy ? Br + ay : 0);
    job.fin = { x0: 0, y0: 0, x1: L, y1: Br, t: T };
    job.stock =
      rl > L + 0.01 || rb > Br + 0.01
        ? { x0: -fx, y0: -fy, x1: Math.max(rl, L) - fx, y1: Math.max(rb, Br) - fy, t: T }
        : { ...job.fin };
    if (head.INCH === '1')
      note('Programme déclaré en pouces : les valeurs sont affichées telles quelles', undefined, 'erreur');
    for (const k in defs) {
      try {
        job.vars[k] = get(k);
      } catch (e) {
        note('Variable « ' + k + ' » : ' + e.message);
      }
    }

    // Repères
    const KO = {};
    const num = k => {
      const s = String(k === undefined || k === '' ? '0' : k).trim();
      return /^\d+$/.test(s) ? String(+s) : s.toUpperCase();
    };
    KO[0] = F.id();
    KO[1] = [-1, 0, 0, L, 0, 1, 0, 0, 0, 0, 1, 0];
    KO[2] = [-1, 0, 0, L, 0, -1, 0, Br, 0, 0, 1, 0];
    KO[3] = [1, 0, 0, 0, 0, -1, 0, Br, 0, 0, 1, 0];
    B.filter(b => b.t === 'ko').forEach(b => {
      const o = obj(b.kv);
      if (o.NR === undefined) return;
      try {
        let m = F.mul(F.mul(F.rotZ(ev(o.D1, 0)), F.rotX(ev(o.KI, 0))), F.rotZ(ev(o.D2, 0)));
        const sx = ev(o.XF, 1) < 0 ? -1 : 1,
          sy = ev(o.YF, 1) < 0 ? -1 : 1,
          sz = ev(o.ZF, 1) < 0 ? -1 : 1;
        m = F.mul(m, [sx, 0, 0, 0, 0, sy, 0, 0, 0, 0, sz, 0]);
        m[3] = ev(o.XP, 0);
        m[7] = ev(o.YP, 0);
        m[11] = ev(o.ZP, 0);
        KO[num(o.NR)] = m;
      } catch (e) {
        note('Repère ' + o.NR + ' illisible : ' + e.message, undefined, 'erreur');
      }
    });
    const frame = k => {
      const m = KO[num(k)];
      if (!m) throw new Error('repère ' + k + ' introuvable');
      return m;
    };

    // Contours -> éléments avec leurs points
    const contours = {};
    B.filter(b => b.t === 'contour').forEach(b => {
      const c = { ko: '0', pts: {}, order: [], arc: {} };
      let cur = [0, 0, 0];
      const E = b.els.map(e => ({ ...e }));
      if (new Set(E.map(e => e.i)).size < E.length)
        E.forEach((e, i) => {
          e.i = i;
        }); // PointLine écrit deux $E0 : woodWOP compte les éléments dans l'ordre
      const co = (e, k, d) => {
        const v = e.kv[k];
        if (v === undefined || v === '') return e.kv['.' + k] !== undefined ? +e.kv['.' + k] : d;
        try {
          return v[0] === '@' ? d + CNC.evaluate(v.slice(1), get) : CNC.evaluate(v, get);
        } catch (x) {
          if (e.kv['.' + k] !== undefined) return +e.kv['.' + k];
          throw x;
        }
      };
      const target = (e, from) => {
        const kv = e.kv,
          z = co(e, 'Z', from[2]);
        if (
          kv.W !== undefined &&
          kv.X === undefined &&
          kv.Y === undefined &&
          kv['.X'] === undefined &&
          kv.L !== undefined
        ) {
          const w = ev(kv.W) * RAD,
            l = ev(kv.L);
          return [from[0] + l * Math.cos(w), from[1] + l * Math.sin(w), z];
        }
        return [co(e, 'X', from[0]), co(e, 'Y', from[1]), z];
      };
      try {
        E.forEach((e, i) => {
          if (e.type === 'KP') {
            cur = [co(e, 'X', 0), co(e, 'Y', 0), co(e, 'Z', 0)];
            if (e.kv.KO !== undefined || e.kv['.KO'] !== undefined)
              c.ko = e.kv.KO !== undefined ? e.kv.KO : e.kv['.KO'];
            c.pts[e.i] = [cur.slice()];
          } else if (e.type === 'KL' || e.type === 'KSL') {
            const q = target(e, cur);
            c.pts[e.i] = [q];
            cur = q;
          } else if (e.type === 'KA' || e.type === 'KSA') {
            const q = target(e, cur),
              ds = Math.round(co(e, 'DS', 0)),
              ccw = ds % 2 === 1;
            let ce = null;
            if (e.kv.R !== undefined && e.kv.R !== '') ce = CNC.centerFromR(cur, q, co(e, 'R', 0), ccw, ds >= 2);
            else if (e.kv.I !== undefined || e.kv['.I'] !== undefined) ce = [co(e, 'I', cur[0]), co(e, 'J', cur[1])];
            if (!ce) throw new Error('arc $E' + e.i + ' sans rayon ni centre utilisable');
            c.pts[e.i] = CNC.arc(cur, q, ce, ccw, true);
            c.arc[e.i] = { r: Math.hypot(cur[0] - ce[0], cur[1] - ce[1]), ccw };
            cur = q;
          } else if (e.type === 'KR' || e.type === 'KF') {
            const nx = E[i + 1],
              v = co(e, 'R', NaN),
              f = isFinite(v) ? v : co(e, 'F', co(e, 'L', NaN));
            const prev = i ? c.pts[E[i - 1].i] : null,
              before = i > 1 ? c.pts[E[i - 2].i].slice(-1)[0] : null;
            if (!nx || nx.type !== 'KL' || !before || !prev || prev.length > 1 || !isFinite(f)) {
              c.pts[e.i] = [cur.slice()];
              if (f !== 0)
                note(
                  'Contour ' +
                    b.id +
                    ', $E' +
                    e.i +
                    ' : ' +
                    (e.type === 'KR' ? 'arrondi' : 'chanfrein') +
                    ' non reproduit, angle laissé vif'
                );
            } else {
              const q = target(nx, cur);
              const u = [before[0] - cur[0], before[1] - cur[1]];
              const w = [q[0] - cur[0], q[1] - cur[1]];
              const lu = Math.hypot(...u);
              const lw = Math.hypot(...w);
              const a = Math.acos(Math.max(-1, Math.min(1, (u[0] * w[0] + u[1] * w[1]) / lu / lw)));
              const d = e.type === 'KR' ? f / Math.tan(a / 2) : f;
              if (!(d > 0) || Math.abs(a - Math.PI) < 1e-3) c.pts[e.i] = [cur.slice()];
              else {
                if (d > lu + 0.001 || d > lw + 0.001)
                  note(
                    'Contour ' + b.id + ', $E' + e.i + ' : arrondi trop grand pour les côtés voisins',
                    undefined,
                    'erreur'
                  );
                const s = [cur[0] + (u[0] / lu) * d, cur[1] + (u[1] / lu) * d, cur[2]];
                const t = [cur[0] + (w[0] / lw) * d, cur[1] + (w[1] / lw) * d, cur[2]];
                prev[prev.length - 1] = s;
                const ccw = -u[0] * w[1] + u[1] * w[0] > 0;
                if (e.type === 'KR') c.arc[e.i] = { r: f, ccw };
                c.pts[e.i] = e.type === 'KR' ? CNC.arc(s, t, CNC.centerFromR(s, t, f, ccw, false), ccw) : [t];
                cur = t;
              }
            }
          } else {
            note(
              'Contour ' + b.id + ', $E' + e.i + ' : élément « ' + (e.type || '?') + ' » non lu',
              undefined,
              'erreur'
            );
            c.pts[e.i] = [cur.slice()];
          }
          c.order.push(e.i);
        });
        contours[b.id] = c;
        c.line = b.line;
        c.end = b.end;
      } catch (e) {
        note('Contour ' + b.id + ' illisible : ' + e.message, undefined, 'erreur');
      }
    });
    const cut = (EA, EE) => {
      const a = String(EA).split(':'),
        z = String(EE).split(':'),
        c = contours[+a[0]];
      if (!c) throw new Error('contour ' + a[0] + ' introuvable');
      const i = c.order.indexOf(Math.round(ev(a[1], 0)));
      const j = c.order.indexOf(Math.round(ev(z[1], c.order[c.order.length - 1])));
      if (i < 0 || j < 0) throw new Error('élément ' + (i < 0 ? EA : EE) + ' introuvable');
      const pts = [c.pts[c.order[i]].slice(-1)[0]];
      const arcs = [];
      const els = i <= j ? c.order.slice(i + 1, j + 1) : [...c.order.slice(i + 1), ...c.order.slice(1, j + 1)]; // contour repris en boucle si la fin est avant le début
      for (const k of els) {
        if (c.arc[k]) arcs.push({ ...c.arc[k], at: pts.length - 1 + (c.pts[k].length >> 1) });
        pts.push(...c.pts[k]);
      }
      return { c, pts, arcs };
    };

    function component(b, o, op, oi) {
      const file = String(o.IN || '')
          .split(/[\\/]/)
          .pop(),
        va = {};
      op.name = 'Composant';
      op.sub = [o.MNM, file].filter(Boolean).join(' · ');
      b.kv
        .filter(([k]) => k === 'VA')
        .forEach(([, v]) => {
          const m = v.trim().match(/^(\S+)\s+(.+)$/);
          if (m) va[m[1]] = ev(m[2]);
        });
      const src = lib[file.toLowerCase()] || inner.shift();
      const M = frame(o.KO);
      const dx = ev(o.XA, 0);
      const dy = ev(o.YA, 0);
      const dz = ev(o.ZA, 0);
      if (src) {
        if (depth > 4) throw new Error('composants imbriqués trop profondément');
        const sub = parse(src, { components: lib, depth: depth + 1, vars: { ...job.vars, ...va } });
        const T0 = p => F.pt(M, [p[0] + dx, p[1] + dy, p[2] + dz]);
        const base = oi;
        job.ops.pop();
        sub.ops.forEach(s => {
          s.geo.forEach(g => {
            if (g.k === 'hole' || g.k === 'slit') {
              g.p = T0(g.p);
              g.dir = F.dir(M, g.dir);
            } else if (g.k === 'path') {
              g.pts = g.pts.map(T0);
              if (F.det2(M) < 0) g.comp = -g.comp;
            } else {
              g.poly = g.poly.map(p => T0([p[0], p[1], 0]));
              g.z += dz;
              if (g.pocket) {
                const f = g.pocket.map;
                g.pocket.map = (x, y) => {
                  const q = f(x, y);
                  return T0([q[0], q[1], 0]);
                };
              }
            }
          });
          s.sub = [file, s.sub].filter(Boolean).join(' · ');
          s.line = b.line;
          s.end = b.end;
          delete s.extra;
          job.ops.push(s);
        });
        if (flips.length) job.ops.slice(oi).forEach(turned);
        sub.notes.forEach(n => note(file + ' : ' + n.msg, n.op === undefined ? undefined : base + n.op, n.lvl));
        return;
      }
      op.missing = file;
      {
        const g = (...k) => {
          for (const n of k) if (va[n] !== undefined) return va[n];
        };
        const x = g('X', 'XA', 'x');
        const y = g('Y', 'YA', 'y');
        if (x !== undefined && y !== undefined) {
          op.sub += ' · X ' + x + ' Y ' + y;
          op.at = F.pt(M, [x + dx, y + dy, T / 2]);
        }
        if (o.MNM) op.name = 'Composant ' + o.MNM;
      }
      if (/^format_r\.mpr$/i.test(file)) {
        // nom courant de mise au format rectangulaire : tour supposé
        const z = va.ZMass !== undefined ? va.ZMass : -1;
        op.name = 'Mise au format';
        op.kind = 'fraisage';
        op.assumed = true;
        op.tool = va.Werkzeug !== undefined ? String(va.Werkzeug) : '';
        op.geo.push({
          k: 'path',
          pts: [
            [L / 2, 0, z],
            [L, 0, z],
            [L, Br, z],
            [0, Br, z],
            [0, 0, z],
            [L / 2, 0, z]
          ],
          comp: -1,
          lead: { a: 'TAN', e: 'TAN' }
        });
        op.info = 'passage supposé, Z ' + z;
        note(
          'Passage SUPPOSÉ : le vrai trajet est dans « ' +
            file +
            " ». Départ, sens et entrée de l'outil inventés. Ajouter ce fichier dans « Outils »",
          oi
        );
        return;
      }
      // Clamex P sur chant : disque Lamello Ø100,4 x 7, profondeur 14 (P-14) ou 10 (P-10), cotes publiées par Lamello. Hauteur A supposée depuis le dessous.
      if (
        /^lamello_4s_45\.mpr$/i.test(file) &&
        op.at &&
        va.A > 0 &&
        Math.abs((va.Angle === undefined ? 90 : va.Angle) - 90) < 0.01
      ) {
        const w = (va.XY_Angle || 0) * RAD;
        const d = F.dir(M, [-Math.sin(w), Math.cos(w), 0]);
        const q = F.pt(M, [va.X + dx, va.Y + dy, va.A + dz]);
        const dep = va.P14 ? 14 : va.P10 ? 10 : 0;
        const on =
          Math.abs(d[0]) > 0.99
            ? Math.min(Math.abs(q[0]), Math.abs(q[0] - L))
            : Math.min(Math.abs(q[1]), Math.abs(q[1] - Br));
        if (dep && on < 1) {
          op.kind = 'chant';
          op.assumed = true;
          op.info = 'prof. ' + dep;
          op.geo.push({ k: 'slit', p: q, dir: d, depth: dep, dia: 100.4, w: 7 });
          note(
            'Rainure Clamex simulée avec les cotes Lamello (disque Ø100,4 × 7, prof. ' +
              dep +
              '), car il manque « ' +
              file +
              ' ». Hauteur Z ' +
              String(va.A).replace('.', ',') +
              " supposée depuis le dessous. Le profil en T n'est pas dessiné",
            oi
          );
          if (!job.lam) {
            job.lam = true;
            note(
              'HOMAG a changé les paramètres de « ' +
                file +
                " » avec woodWOP 7 : vérifier la position du Clamex dans woodWOP avant d'usiner",
              oi
            );
          }
          return;
        }
      }
      op.unsupported = true;
      note(
        'Composant « ' +
          (file || '?') +
          " » : ses usinages sont dans un autre fichier. L'ajouter dans « Outils » pour les voir",
        oi,
        'erreur'
      );
      if (op.at) job.notes[job.notes.length - 1].p = op.at;
    }

    const flips = [],
      macros = B.filter(b => b.t === 'macro');
    /* Pièce retournée : on ramène l'usinage dans le repère de la pièce d'origine, retournement par retournement.
       'x' = de gauche à droite (le bord gauche passe à droite), 'y' = d'avant en arrière. */
    const turned = op => {
      if (op.geo.some(g => g.k === 'bevel')) {
        op.geo = [];
        op.unsupported = true;
        note('Sciage incliné après retournement : non simulé', job.ops.indexOf(op), 'erreur');
        return;
      }
      for (let q = flips.length - 1; q >= 0; q--) turn(op, flips[q]);
      op.flip = flips.length % 2 === 1;
    };
    const turn = (op, ax) =>
      op.geo.forEach(g => {
        const X = v => (ax === 'x' ? L - v : v);
        const Y = v => (ax === 'y' ? Br - v : v);
        const P = p => [X(p[0]), Y(p[1]), T - p[2]];
        g.face = g.face === 'bottom' ? 'top' : 'bottom';
        if (g.k === 'hole' || g.k === 'slit') {
          g.p = P(g.p);
          g.dir = [ax === 'x' ? -g.dir[0] : g.dir[0], ax === 'y' ? -g.dir[1] : g.dir[1], -g.dir[2]];
        } else if (g.k === 'path') {
          g.pts = g.pts.map(P);
          g.comp = -g.comp;
        } else {
          g.poly = g.poly.map(p => [X(p[0]), Y(p[1])]);
          g.z = T - g.z;
          if (g.pocket) {
            const f = g.pocket.map;
            g.pocket.map = (x, y) => {
              const q = f(x, y);
              return [X(q[0]), Y(q[1])];
            };
          }
        }
      });
    // Sens du retournement : le bord de référence reste contre la butée. Zéro à droite (repère 1) = gauche-droite, zéro derrière (repère 3) = avant-arrière.
    const axisAfter = b => {
      let r = 0,
        f = 0;
      for (const m of macros.slice(macros.indexOf(b) + 1)) {
        if (m.id === 117) break;
        const k = num(obj(m.kv).KO);
        if (k === '1' || k === '2') r++;
        else if (k === '3') f++;
      }
      return f > r ? 'y' : 'x';
    };
    B.filter(b => b.t === 'macro').forEach(b => {
      const o = obj(b.kv);
      if (b.id === 100) return;
      if (b.id === 101) {
        if (o.KM) job.title = job.title || o.KM;
        return;
      }
      const oi = job.ops.length;
      const op = {
        name: NAMES[b.id] || b.name || 'Macro ' + b.id,
        macro: '<' + b.id + ' ' + b.name,
        line: b.line,
        end: b.end,
        geo: [],
        tool: '',
        kind: 'autre'
      };
      job.ops.push(op);
      if (o.MNM && NAMES[b.id]) op.sub = o.MNM;
      try {
        const cond = o['??'];
        if (
          (o.EN !== undefined && o.EN !== '' && !ev(o.EN, 1)) ||
          (cond !== undefined && cond !== '' && !ev(cond, 1))
        ) {
          op.off = true;
        }
        const pickTool = () => {
          const t = o.TNO !== undefined && o.TNO !== '' ? o.TNO : o.T_;
          if (t === undefined || t === '') return '';
          try {
            return String(ev(t));
          } catch (_) {
            return String(t);
          }
        };
        op.tool = pickTool();
        // Avance F_ en m/min (certains exports l'écrivent en mm/min). Rotation S_ : niveau 0, 1, 2 pour les perçages, tr/min ailleurs. « STANDARD » = base d'outils de la machine.
        {
          const n = v => {
            try {
              return ev(v, 0) || 0;
            } catch (_) {
              return 0;
            }
          };
          const S = o.S_ !== undefined ? o.S_ : o.S;
          const f = n(o.F_);
          const drill = b.id === 102 || b.id === 103 || b.id === 131;
          op.feed = f > 100 ? f / 1000 : f;
          if (n(S) >= 500) op.rpm = n(S);
          else if (drill && /^\s*[012]\s*$/.test(S || '')) op.spin = ['lente', 'normale', 'rapide'][+S];
        }
        const row = m => {
          // rangée de perçages AN x AB
          const n = Math.max(1, Math.round(ev(o.AN, 1))),
            ab = ev(o.AB, 32),
            xr = o.XR,
            yr = o.YR;
          let d;
          if ((xr !== undefined && xr !== '') || (yr !== undefined && yr !== '')) d = [ev(xr, 0), ev(yr, 0), 0];
          else d = m || [1, 0, 0];
          if (!m && o.WI !== undefined && o.WI !== '' && ev(o.WI, 0))
            d = [Math.cos(ev(o.WI) * RAD), Math.sin(ev(o.WI) * RAD), 0];
          const l = Math.hypot(...d) || 1,
            mid = Math.round(ev(o.MI, 0)) === 1 ? (n - 1) / 2 : 0;
          return Array.from({ length: n }, (_, k) => d.map(v => (v / l) * (k - mid) * ab));
        };
        if (b.id === 102 || b.id === 131) {
          op.kind = 'percage';
          const M = frame(o.KO);
          const dia = ev(o.DU, 0);
          const under = b.id === 131 || /U$/i.test(o.BM || '');
          const thr = /^(LSL|SSS)/i.test(o.BM || '');
          const z = under ? 0 : ev(o.ZA, T);
          if (!dia && !op.tool) throw new Error('ni diamètre ni outil');
          row().forEach(q =>
            op.geo.push({
              k: 'hole',
              p: F.pt(M, [ev(o.XA) + q[0], ev(o.YA) + q[1], z]),
              dir: F.dir(M, [0, 0, under ? 1 : -1]),
              depth: ev(o.TI, thr ? T : NaN),
              dia,
              through: thr && F.flat(M)
            })
          );
          op.info = (thr ? 'débouchant' : 'prof. ' + ev(o.TI)) + (under ? ', par-dessous' : '');
        } else if (b.id === 103) {
          op.kind = 'chant';
          const M = frame(o.KO),
            dia = ev(o.DU, 0),
            bm = (o.BM || 'XP').toUpperCase(),
            w = ev(o.WI, 0) * RAD;
          const d = { XP: [1, 0, 0], XM: [-1, 0, 0], YP: [0, 1, 0], YM: [0, -1, 0], C: [Math.cos(w), Math.sin(w), 0] }[
            bm
          ];
          if (!d) throw new Error('sens BM="' + o.BM + '" non reconnu');
          if (!dia && !op.tool) throw new Error('ni diamètre ni outil');
          row([Math.abs(d[1]), Math.abs(d[0]), 0]).forEach(q =>
            op.geo.push({
              k: 'hole',
              p: F.pt(M, [ev(o.XA) + q[0], ev(o.YA) + q[1], ev(o.ZA, T / 2)]),
              dir: F.dir(M, d),
              depth: ev(o.TI),
              dia
            })
          );
          op.info = 'sens ' + bm + ', prof. ' + ev(o.TI);
        } else if (b.id === 105 || b.id === 140) {
          op.kind = 'fraisage';
          const { c, pts, arcs } = cut(o.EA, o.EE),
            M = frame(c.ko);
          if (!F.flat(M)) throw new Error('contour dans un plan incliné');
          const za = b.id === 140 ? o.ZM : o.ZA;
          const rel = za === undefined || za === '' || String(za)[0] === '@';
          const zv = rel ? ev(String(za || '@0').slice(1), 0) : ev(za);
          const rk = String(o.RK || 'NOWRK').toUpperCase();
          const s = /^(WRKL|WRK|1)$/.test(rk) ? 1 : /^(WRKR|2)$/.test(rk) ? -1 : 0;
          const det = F.det2(M) < 0 ? -1 : 1;
          const inn = s ? arcs.filter(a => a.ccw === s > 0).sort((a, b) => a.r - b.r) : []; // arcs où la fraise passe à l'intérieur
          const local = pts.map(p => [p[0], p[1], rel ? p[2] + zv : zv]);
          op.geo.push({
            k: 'path',
            pts: local.map(p => F.pt(M, p)),
            comp: s * det,
            rin: inn.length ? inn[0].r : 0,
            rat: inn.length ? inn[0].at : 0,
            lead:
              b.id === 105 && s
                ? {
                    a: String(o.MDA || '')
                      .slice(0, 3)
                      .toUpperCase(),
                    e: String(o.MDE || '')
                      .slice(0, 3)
                      .toUpperCase()
                  }
                : null
          });
          op.info =
            (s ? 'correction ' + (s > 0 ? 'gauche' : 'droite') : 'sans correction') +
            ', contour ' +
            String(o.EA).split(':')[0];
          op.extra = [c.line, c.end];
          if (b.id === 140)
            note(
              "Fraisage vectoriel : simulé avec un outil vertical, l'inclinaison éventuelle n'est pas reproduite",
              oi
            );
          if (s && det < 0)
            note("Correction de rayon dans un repère en miroir : vérifier le côté de l'outil dans woodWOP", oi);
        } else if (b.id === 109) {
          op.kind = 'rainure';
          const M = frame(o.KO);
          const a = F.pt(M, [ev(o.XA), ev(o.YA), 0]);
          const e = F.pt(M, [ev(o.XE), ev(o.YE), 0]);
          const nb = ev(o.NB, NaN);
          const l = Math.hypot(e[0] - a[0], e[1] - a[1]);
          if (!F.flat(M)) throw new Error('rainure dans un plan incliné');
          if (!(nb > 0)) throw new Error('largeur NB absente');
          if (!(l > 0)) throw new Error('longueur nulle');
          const rk = String(o.RK || 'NOWRK').toUpperCase();
          const s = (/^(WRKL|WRK|1)$/.test(rk) ? 1 : /^(WRKR|2)$/.test(rk) ? -1 : 0) * (F.det2(M) < 0 ? -1 : 1);
          const u = [(e[0] - a[0]) / l, (e[1] - a[1]) / l];
          const n = [-u[1], u[0]];
          const lo = (s * nb) / 2 - nb / 2;
          const hi = (s * nb) / 2 + nb / 2;
          const z = o.Z_ !== undefined && o.Z_ !== '' ? ev(o.Z_) : T - ev(o.TI);
          op.geo.push({
            k: 'area',
            z,
            dia: nb,
            slot: true,
            full: /^(MOD)?0$/i.test(o.EM || 'MOD0'),
            score: ev(o.TV, 0),
            poly: [
              [a[0] + n[0] * lo, a[1] + n[1] * lo],
              [e[0] + n[0] * lo, e[1] + n[1] * lo],
              [e[0] + n[0] * hi, e[1] + n[1] * hi],
              [a[0] + n[0] * hi, a[1] + n[1] * hi]
            ]
          });
          op.way = DIRT[String(o.MN || '').toUpperCase()];
          op.info = 'largeur ' + nb + ', prof. ' + Math.round((T - z) * 100) / 100;
        } else if (b.id === 124) {
          // Lame inclinée. WI = 90 : lame verticale (axe de l'outil couché). La tête est du côté haut, à gauche du sens d'avance (constaté dans woodWOP).
          op.kind = 'rainure';
          const M = frame(o.KO);
          if (!F.flat(M) || F.det2(M) < 0) throw new Error('sciage incliné dans un repère incliné ou en miroir');
          const za = ev(o.ZA, T);
          const a = F.pt(M, [ev(o.XA), ev(o.YA), 0]);
          const e = F.pt(M, [ev(o.XE), ev(o.YE), 0]);
          const l = Math.hypot(e[0] - a[0], e[1] - a[1]);
          const wi = ev(o.WI, 90);
          const nb = ev(o.NB, 0) || 3.2;
          const tilt = Math.abs(wi) > 45 ? 90 - Math.abs(wi) : Math.abs(wi);
          const q = tilt * RAD;
          if (!(l > 0)) throw new Error('longueur nulle');
          if (tilt < 0) throw new Error('tête sous la pièce (WI ' + wi + ')');
          const u = [(e[0] - a[0]) / l, (e[1] - a[1]) / l];
          const h = [-u[1], u[0]];
          const z = o.Z_ !== undefined && o.Z_ !== '' ? ev(o.Z_) : za - ev(o.TI) * Math.cos(q);
          const rk = String(o.RK || 'NOWRK').toUpperCase();
          const sd = /^(WRKL|WRK|1)$/.test(rk) ? 1 : /^(WRKR|2)$/.test(rk) ? -1 : 0;
          const sh = ((sd - 1) * nb) / 2 / Math.cos(q) + (za - T) * Math.tan(q);
          const W = p => [p[0] + h[0] * sh, p[1] + h[1] * sh];
          op.geo.push({ k: 'bevel', a: W(a), b: W(e), h, tilt, nb, z, score: ev(o.TV, 0), dia: nb });
          op.tilt = tilt;
          op.info = 'lame inclinée de ' + Math.round(tilt * 100) / 100 + '°, prof. ' + Math.round((T - z) * 100) / 100;
          if (!job.saw) {
            job.saw = true;
            note(
              "Sciage incliné : l'angle et le côté de la tête dépendent de la machine. Ils sont supposés ici, à contrôler dans woodWOP",
              oi
            );
          }
        } else if (b.id === 112) {
          op.kind = 'poche';
          const M = frame(o.KO);
          if (!F.flat(M)) throw new Error('poche dans un plan incliné');
          const poly = CNC.roundRect(ev(o.XA), ev(o.YA), ev(o.LA), ev(o.BR), ev(o.RD, 0), ev(o.WI, 0)).map(p =>
            F.pt(M, [p[0], p[1], 0])
          );
          const xa = ev(o.XA),
            ya = ev(o.YA),
            w = ev(o.WI, 0) * RAD,
            cw = Math.cos(w),
            sw = Math.sin(w);
          op.geo.push({
            k: 'area',
            z: ev(o.ZA, T) - ev(o.TI),
            poly,
            pocket: {
              l: ev(o.LA),
              b: ev(o.BR),
              rd: ev(o.RD, 0),
              depth: T - (ev(o.ZA, T) - ev(o.TI)),
              zt: ev(o.ZT, 0),
              xy: ev(o.XY, 80),
              ccw: Math.round(ev(o.DS, 1)) === 1,
              map: (x, y) => F.pt(M, [xa + x * cw - y * sw, ya + x * sw + y * cw, 0])
            }
          });
          op.info = ev(o.LA) + ' × ' + ev(o.BR) + ', prof. ' + ev(o.TI);
        } else {
          if (b.id === 139) {
            component(b, o, op, oi);
            return;
          }
          if (b.id === 117) {
            op.stop = true;
            op.sub = o.KM || o.MNM || '';
            op.name = 'Arrêt machine';
            if (/flip|turn|wend|umdreh|retourn|girar|volt/i.test(op.sub)) {
              op.turn = axisAfter(b);
              flips.push(op.turn);
              op.name = 'Retourner la pièce';
              op.info = op.turn === 'x' ? 'de gauche à droite' : "d'avant en arrière";
              note('Retourner la pièce ' + op.info + ' (sens déduit du point zéro utilisé ensuite)', oi, 'info');
            }
            return;
          }
          op.unsupported = true;
          note('Macro ' + op.macro + " non simulée : ses usinages n'apparaissent pas en 3D", oi, 'erreur');
        }
        for (const g of op.geo)
          if (
            (g.pts || g.poly || (g.k === 'bevel' ? [g.a, g.b, [g.z, g.tilt]] : [[...g.p, g.depth]])).some(p =>
              p.some(v => !isFinite(v))
            )
          )
            throw new Error('une coordonnée manque');
        if (flips.length) turned(op);
      } catch (e) {
        op.geo = [];
        op.unsupported = true;
        note(op.name + ' non simulé : ' + e.message, oi, 'erreur');
      }
    });
    return job;
  }
  /* Traduction du code, ligne par ligne, d'après la description du format MPR. Rien n'est écrit quand le sens n'est pas connu. */
  const RKT = {
    NOWRK: 'outil centré sur la ligne',
    WRKL: 'outil à gauche de la ligne',
    WRK: 'outil à gauche de la ligne',
    WRKR: 'outil à droite de la ligne'
  };
  const DIRT = { GL: 'en avalant', GGL: 'en opposition' };
  const APP = { TAN: 'tangentielle', SEI: 'par le côté', SEN: 'verticale' };
  const say = (v, t) => t[String(v).toUpperCase()];
  const mm = t => v => t + ' : ' + v + ' mm';
  const std = (t, u) => v => t + ' : ' + (/^STANDARD$/i.test(v) ? "celle de la base d'outils" : v + (u || ''));
  const COM = {
    MNM: v => 'nom : ' + v,
    KM: v => v && 'commentaire',
    KO: v => 'repère ' + v + (/^0+$/.test(v) ? ' (celui de la pièce)' : ''),
    TNO: v => 'outil n° ' + v,
    T_: v => 'outil n° ' + v,
    TI: mm('profondeur'),
    F_: std('avance', ' m/min'),
    RK: v => say(v, RKT),
    HP: v => 'hotte : ' + (['automatique', 'basse', 'au milieu', 'haute'][v] || v),
    SP: v => 'broche : ' + (['automatique', 'gauche', 'droite', 'gauche et droite'][v] || v),
    YVE: v => 'décalage Y de la 2e broche : ' + v,
    EN: v => (+v ? 'étape active' : 'étape désactivée'),
    '??': () => "condition d'exécution"
  };
  const DRILL = {
    XA: mm('position X'),
    YA: mm('position Y'),
    ZA: mm('position Z'),
    DU: mm('diamètre'),
    AN: v => 'nombre de trous : ' + v,
    AB: mm('entraxe des trous'),
    MI: v => (+v ? 'XA et YA = milieu de la rangée' : 'XA et YA = premier trou'),
    XR: v => 'direction de la rangée en X : ' + v,
    YR: v => 'direction de la rangée en Y : ' + v,
    WI: v => 'angle : ' + v + '°',
    S_: v => 'rotation ' + (['lente', 'normale', 'rapide'][v] || v),
    BM: v =>
      ({
        LS: 'trou borgne',
        SS: 'trou borgne',
        LSL: 'trou traversant',
        SSS: 'trou traversant',
        XP: 'perce le chant gauche, vers +X',
        XM: 'perce le chant droit, vers −X',
        YP: 'perce le chant avant, vers +Y',
        YM: 'perce le chant arrière, vers −Y'
      })[v.toUpperCase()]
  };
  const DICT = {
    head: {
      VERSION: () => 'version du format',
      INCH: v => (+v ? 'dimensions en pouces' : 'dimensions en mm'),
      _BSX: mm('longueur finie'),
      _BSY: mm('largeur finie'),
      _BSZ: mm('épaisseur')
    },
    100: {
      LA: v => 'longueur finie : ' + v,
      BR: v => 'largeur finie : ' + v,
      DI: v => 'épaisseur : ' + v,
      AX: mm('surcote totale du brut en X'),
      AY: mm('surcote totale du brut en Y'),
      FNX: mm('pièce finie décalée dans le brut en X'),
      FNY: mm('pièce finie décalée dans le brut en Y'),
      RNX: mm('brut décalé de la butée en X'),
      RNY: mm('brut décalé de la butée en Y'),
      RL: mm('longueur du brut'),
      RB: mm('largeur du brut')
    },
    102: DRILL,
    103: DRILL,
    131: DRILL,
    105: {
      EA: v => 'début du contour : ' + v,
      EE: v => 'fin du contour : ' + v,
      ZA: v => "hauteur Z de l'outil : " + v,
      MDA: v => 'entrée ' + (APP[v.slice(0, 3).toUpperCase()] || v),
      MDE: v => 'sortie ' + (APP[v.slice(0, 3).toUpperCase()] || v),
      S_: std('rotation')
    },
    109: {
      XA: mm('départ X'),
      YA: mm('départ Y'),
      ZA: v => 'surface de référence Z : ' + v,
      XE: mm('arrivée X'),
      YE: mm('arrivée Y'),
      NB: mm('largeur de la rainure'),
      TV: mm("profondeur de l'incision avant sciage"),
      MV: v => 'incision ' + say(v, DIRT),
      MN: v => 'sciage ' + say(v, DIRT),
      EM: v =>
        say(v, { MOD0: "pleine profondeur jusqu'aux deux bouts", MOD1: 'longueur de coupe limitée aux deux bouts' }),
      S_: std('rotation')
    },
    124: {
      XA: v => 'départ X : ' + v,
      YA: v => 'départ Y : ' + v,
      XE: v => 'arrivée X : ' + v,
      YE: v => 'arrivée Y : ' + v,
      ZA: v => 'hauteur Z de cette ligne : ' + v,
      WI: v => 'angle de la lame (90 = verticale) : ' + v,
      Z_: v => 'fond de la coupe, en Z : ' + v,
      NB: v => 'largeur du trait : ' + v,
      TV: v => "profondeur de l'incision : " + v,
      MV: v => 'incision ' + say(v, DIRT),
      MN: v => 'sciage ' + say(v, DIRT),
      EM: v =>
        say(v, { MOD0: "pleine profondeur jusqu'aux deux bouts", MOD1: 'longueur de coupe limitée aux deux bouts' }),
      S_: std('rotation')
    },
    112: {
      XA: mm('centre X'),
      YA: mm('centre Y'),
      LA: mm('longueur de la poche'),
      BR: mm('largeur de la poche'),
      RD: mm('rayon des angles'),
      ZT: v => (+v ? 'profondeur par passe : ' + v + ' mm' : 'en une seule passe'),
      XY: v => 'recouvrement : ' + v + ' %',
      WI: v => 'angle : ' + v + '°',
      S_: std('rotation')
    },
    139: {
      IN: v => 'sous-programme appelé : ' + v,
      XA: mm('position X'),
      YA: mm('position Y'),
      VA: v => {
        const m = v.trim().match(/^(\S+)\s+(.+)$/);
        return (
          m &&
          (/^werkzeug$/i.test(m[1])
            ? "transmet l'outil n° " + m[2]
            : /^zmass$/i.test(m[1])
              ? 'transmet la hauteur Z : ' + m[2] + ' mm'
              : 'transmet ' + m[1] + ' = ' + m[2])
        );
      }
    }
  };
  const TITLE = { ...NAMES, 100: 'Pièce', 117: 'Arrêt machine', 101: 'Commentaire', 139: 'Composant (sous-programme)' };
  function explain(lines) {
    let at = '';
    return lines.map(raw => {
      const s = raw.trim();
      let m;
      if (/^\[H/i.test(s)) {
        at = 'head';
        return 'En-tête';
      }
      if (/^\[\d/.test(s)) {
        at = 'vars';
        return 'Variables';
      }
      if (/^\[K/i.test(s)) {
        at = '';
        return 'Repères';
      }
      if ((m = s.match(/^\](\d+)/))) {
        at = '';
        return 'Contour ' + m[1];
      }
      if (s === '!') {
        at = '';
        return 'Fin du programme';
      }
      if ((m = s.match(/^<\s*(\d+)/))) {
        at = m[1];
        return TITLE[at] || '';
      }
      m = s.match(/^([^=\s"]+)\s*=\s*"?(.*?)"?\s*$/);
      if (!m || m[2] === '' || !DICT[at]) return '';
      const f = DICT[at][m[1]] || (at !== 'head' && COM[m[1]]),
        t = f && f(m[2]);
      return t && !/undefined/.test(t) ? t : '';
    });
  }
  CNC.register({
    explain,
    id: 'woodwop',
    nom: 'woodWOP (Homag, Weeke)',
    ext: ['mpr'],
    etat: 'Principal',
    parse,
    detect: (t, n) =>
      /<\s*100\s*\\/.test(t) ? 1 : /^\s*\[H/m.test(t) && /VERSION=/.test(t) ? 0.8 : /\.mprx?e?$/i.test(n) ? 0.3 : 0
  });
})();
