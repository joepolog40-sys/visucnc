/* VisuCNC — cœur : registre des connecteurs, formules, géométrie, contrôles.
   Repère commun : X longueur, Y largeur, Z = 0 sous le panneau, Z = épaisseur dessus. Tout en mm. */
(function (root) {
  'use strict';
  const CNC = root.CNC = { connectors: [] };
  const RAD = Math.PI / 180;

  /* ---------- Registre des connecteurs ----------
     Un connecteur = { id, nom, ext:[...], etat, detect(texte, nomFichier) -> 0..1, parse(texte, options) -> job } */
  CNC.register = c => { CNC.connectors.push(c); };
  CNC.detect = (text, name) => {
    let best = null, score = 0;
    for (const c of CNC.connectors) { const s = c.detect(text, name || ''); if (s > score) { score = s; best = c; } }
    return best;
  };
  CNC.newJob = () => ({ stock: { x0: 0, y0: 0, x1: 0, y1: 0, t: 0 }, fin: null, ops: [], notes: [], vars: {}, title: '' });

  /* ---------- Évaluateur de formules (aucun eval) ---------- */
  const FN = {
    SIN: a => Math.sin(a * RAD), COS: a => Math.cos(a * RAD), TAN: a => Math.tan(a * RAD),
    ARCSIN: a => Math.asin(a) / RAD, ARCCOS: a => Math.acos(a) / RAD, ARCTAN: a => Math.atan(a) / RAD,
    ASIN: a => Math.asin(a) / RAD, ACOS: a => Math.acos(a) / RAD, ATAN: a => Math.atan(a) / RAD,
    SQRT: Math.sqrt, SQR: Math.sqrt, ABS: Math.abs, EXP: Math.exp, LN: Math.log,
    INT: Math.trunc, ROUND: Math.round, FLOOR: Math.floor, CEIL: Math.ceil,
    MIN: Math.min, MAX: Math.max, PREC: (a, n) => { const k = 10 ** n; return Math.round(a * k) / k; }
  };
  CNC.evaluate = function (src, lookup) {
    if (typeof src === 'number') return src;
    const s = String(src).trim();
    if (s === '') return NaN;
    if (/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s)) return parseFloat(s);
    const tok = s.match(/\d+\.?\d*(?:e[+-]?\d+)?|\.\d+|<=|>=|<>|!=|==|&&|\|\||[\p{L}_$][\p{L}\p{N}_$.]*|[-+*/^(),=<>!%]/giu) || [];
    if (tok.join('').replace(/\s/g, '') !== s.replace(/\s/g, '')) throw new Error('formule illisible : ' + s);
    let i = 0;
    const up = () => (tok[i] || '').toUpperCase(), eat = v => up() === v ? (i++, true) : false;
    const need = v => { if (!eat(v)) throw new Error('« ' + v + ' » attendu dans : ' + s); };
    function expr() {
      if (eat('IF')) { const c = or(); need('THEN'); const a = expr(); need('ELSE'); const b = expr(); return c ? a : b; }
      return or();
    }
    function or() { let a = and(); while (up() === 'OR' || up() === '||') { i++; const b = and(); a = (a || b) ? 1 : 0; } return a; }
    function and() { let a = cmp(); while (up() === 'AND' || up() === '&&') { i++; const b = cmp(); a = (a && b) ? 1 : 0; } return a; }
    function cmp() {
      let a = add();
      while (/^(=|==|<|>|<=|>=|<>|!=)$/.test(up())) {
        const o = tok[i++], b = add(), e = Math.abs(a - b) < 1e-9;
        a = ({ '=': e, '==': e, '<>': !e, '!=': !e, '<': a < b && !e, '>': a > b && !e, '<=': a < b || e, '>=': a > b || e })[o] ? 1 : 0;
      }
      return a;
    }
    function add() { let a = mul(); for (;;) { if (eat('+')) a += mul(); else if (eat('-')) a -= mul(); else return a; } }
    function mul() {
      let a = una();
      for (;;) {
        if (eat('*')) a *= una(); else if (eat('/')) a /= una();
        else if (eat('MOD') || eat('%')) a %= una(); else if (eat('DIV')) a = Math.trunc(a / una()); else return a;
      }
    }
    function una() { if (eat('-')) return -una(); if (eat('+')) return una(); if (eat('NOT') || eat('!')) return una() ? 0 : 1; return pow(); }
    function pow() { const a = atom(); return eat('^') ? a ** una() : a; }
    function atom() {
      if (eat('(')) { const v = expr(); need(')'); return v; }
      const t = tok[i++];
      if (t === undefined) throw new Error('formule incomplète : ' + s);
      if (/^[\d.]/.test(t)) return parseFloat(t);
      const f = FN[t.toUpperCase().replace(/^MATH\./, '')];
      if (f && tok[i] === '(') { i++; const a = [expr()]; while (eat(',')) a.push(expr()); need(')'); return f(...a); }
      if (/^(YES|TRUE)$/i.test(t)) return 1;
      if (/^(NO|FALSE)$/i.test(t)) return 0;
      const v = lookup ? lookup(t) : undefined;
      if (v !== undefined) return v;
      if (/^(MATH\.)?PI$/i.test(t)) return Math.PI;
      throw new Error('variable inconnue : ' + t);
    }
    const v = expr();
    if (i < tok.length) throw new Error('formule illisible : ' + s);
    return v;
  };
  /* Table de variables : casse exacte d'abord, puis sans tenir compte de la casse. */
  CNC.scope = function (defs, extra) {
    const cache = {}, busy = {};
    const find = n => {
      if (n in defs) return n;
      const u = n.toUpperCase(); return Object.keys(defs).find(k => k.toUpperCase() === u);
    };
    const get = n => {
      const k = find(n);
      if (k === undefined) { const e = extra && extra[n.toUpperCase()]; return e; }
      if (k in cache) return cache[k];
      if (busy[k]) throw new Error('variable en boucle : ' + k);
      busy[k] = 1; try { return cache[k] = CNC.evaluate(defs[k], get); } finally { busy[k] = 0; }
    };
    return get;
  };

  /* ---------- Géométrie ---------- */
  CNC.arc = function (a, b, c, ccw, full) {   // points après a, jusqu'à b inclus ; c = centre ; Z interpolé
    const r = Math.hypot(a[0] - c[0], a[1] - c[1]);
    let s = Math.atan2(a[1] - c[1], a[0] - c[0]), e = Math.atan2(b[1] - c[1], b[0] - c[0]), d = e - s;
    if (ccw) { while (d <= 1e-9) d += 2 * Math.PI; } else { while (d >= -1e-9) d -= 2 * Math.PI; }
    if (!full && Math.abs(Math.abs(d) - 2 * Math.PI) < 1e-6 && Math.hypot(a[0] - b[0], a[1] - b[1]) > 1e-6) d = 0;
    const st = Math.min(6 * RAD, 2 * Math.acos(Math.max(0, 1 - .015 / Math.max(r, .02))));
    const n = Math.max(1, Math.ceil(Math.abs(d) / Math.max(st, .5 * RAD))), out = [];
    for (let k = 1; k < n; k++) {
      const q = s + d * k / n; out.push([c[0] + r * Math.cos(q), c[1] + r * Math.sin(q), a[2] + (b[2] - a[2]) * k / n]);
    }
    out.push(b.slice()); return out;
  };
  CNC.centerFromR = function (a, b, r, ccw, large) {
    const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy); r = Math.abs(r);
    if (d < 1e-9) return null;
    const h = Math.sqrt(Math.max(0, r * r - d * d / 4)), sg = (ccw ? 1 : -1) * (large ? -1 : 1);
    return [(a[0] + b[0]) / 2 - sg * h * dy / d, (a[1] + b[1]) / 2 + sg * h * dx / d];
  };
  CNC.roundRect = function (cx, cy, l, b, r, angDeg) {
    r = Math.max(0, Math.min(r || 0, l / 2, b / 2)); const p = [], n = r > 0 ? 12 : 0;
    for (const [sx, sy, a0] of [[1, 1, 0], [-1, 1, 90], [-1, -1, 180], [1, -1, 270]])
      for (let k = 0; k <= n; k++) {
        const q = (a0 + (n ? 90 * k / n : 0)) * RAD;
        p.push([sx * (l / 2 - r) + r * Math.cos(q), sy * (b / 2 - r) + r * Math.sin(q)]);
      }
    const c = Math.cos((angDeg || 0) * RAD), s = Math.sin((angDeg || 0) * RAD);
    return p.map(([x, y]) => [cx + x * c - y * s, cy + x * s + y * c]);
  };
  /* Correction de rayon : side = +1 à gauche du trajet, -1 à droite. */
  CNC.offset = function (pts, r, side) {
    const P = [pts[0]]; for (const p of pts) { const q = P[P.length - 1]; if (Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6) P.push(p); }
    if (P.length < 2) return { pts: pts.slice(), bad: false };
    const U = []; for (let i = 0; i + 1 < P.length; i++) { const d = Math.hypot(P[i + 1][0] - P[i][0], P[i + 1][1] - P[i][1]); U.push([(P[i + 1][0] - P[i][0]) / d, (P[i + 1][1] - P[i][1]) / d]); }
    const o = side * r, at = (p, u) => [p[0] - u[1] * o, p[1] + u[0] * o, p[2]], out = [at(P[0], U[0])], ends = [];
    for (let i = 1; i < P.length - 1; i++) {
      const a = U[i - 1], b = U[i], cr = a[0] * b[1] - a[1] * b[0], dt = a[0] * b[0] + a[1] * b[1], ang = Math.atan2(cr, dt), p = P[i], s0 = out.length;
      if (cr * side < 0 && Math.abs(ang) > .18 || dt < -.999) {          // angle extérieur : l'outil tourne autour
        const n = Math.max(1, Math.ceil(Math.abs(ang) / .18));
        for (let k = 0; k <= n; k++) { const q = ang * k / n, c = Math.cos(q), s = Math.sin(q); out.push(at(p, [a[0] * c - a[1] * s, a[0] * s + a[1] * c])); }
      } else out.push([p[0] - (a[1] + b[1]) * o / (1 + dt), p[1] + (a[0] + b[0]) * o / (1 + dt), p[2]]);
      ends.push([s0, out.length - 1]);
    }
    out.push(at(P[P.length - 1], U[U.length - 1])); ends.push([out.length - 1, out.length - 1]);
    let bad = false, from = 0;
    ends.forEach(([s0, e0], i) => { const a = out[from], b = out[s0]; if ((b[0] - a[0]) * U[i][0] + (b[1] - a[1]) * U[i][1] < -1e-4) bad = true; from = e0; });
    return { pts: out, bad };
  };

  /* ---------- Matrices 3x4 pour les repères ---------- */
  CNC.frame = {
    id: () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0],
    mul(a, b) {
      const o = []; for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++)
        o[i * 4 + j] = a[i * 4] * b[j] + a[i * 4 + 1] * b[4 + j] + a[i * 4 + 2] * b[8 + j] + (j === 3 ? a[i * 4 + 3] : 0);
      return o;
    },
    rotZ(d) { const c = Math.cos(d * RAD), s = Math.sin(d * RAD); return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0]; },
    rotX(d) { const c = Math.cos(d * RAD), s = Math.sin(d * RAD); return [1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0]; },
    pt: (m, p) => [0, 1, 2].map(i => m[i * 4] * p[0] + m[i * 4 + 1] * p[1] + m[i * 4 + 2] * p[2] + m[i * 4 + 3]),
    dir: (m, p) => [0, 1, 2].map(i => m[i * 4] * p[0] + m[i * 4 + 1] * p[1] + m[i * 4 + 2] * p[2]),
    det2: m => m[0] * m[5] - m[1] * m[4],
    flat: m => Math.abs(m[2]) + Math.abs(m[6]) + Math.abs(m[8]) + Math.abs(m[9]) < 1e-6 && m[10] > 0
  };

  /* ---------- Du job aux mouvements simulés + contrôles ----------
     tools : { 'numéro': diamètre }.  Mouvement : { op, k:'line'|'area'|'cyl', face:'top'|'bottom', a, b, r, poly, z0, dur } */
  CNC.build = function (job, tools) {
    const S = job.stock, T = S.t, moves = [], checks = [], unknown = new Set(), F = v => (Math.round(v * 100) / 100).toString().replace('.', ',');
    const say = (lvl, op, msg) => { const d = checks.find(c => c.op === op && c.base === msg); if (d) { d.n++; d.msg = msg + ' (×' + d.n + ')'; } else checks.push({ lvl, op, msg, base: msg, n: 1 }); };
    job.notes.forEach(n => say(n.lvl || 'attention', n.op === undefined ? -1 : n.op, n.msg));
    const inside = (x, y, m) => x >= S.x0 - m && x <= S.x1 + m && y >= S.y0 - m && y <= S.y1 + m;
    job.ops.forEach((op, oi) => {
      op.first = moves.length;
      const diaOf = g => {
        if (g.dia > 0) return g.dia;
        const d = op.tool !== undefined && op.tool !== '' ? tools[op.tool] : 0;
        if (d > 0) return d;
        unknown.add(op.tool || '?'); return 0;
      };
      let noTool = false;
      if (!op.off) for (const g of op.geo) {
        if (g.k === 'hole') {
          let d = diaOf(g); if (!d) { noTool = true; d = 5; }
          const n = Math.hypot(...g.dir), u = g.dir.map(v => v / n), end = g.p.map((v, i) => v + u[i] * g.depth);
          g.d = d;
          if (Math.abs(u[2]) > .9999) {
            const top = u[2] < 0, zEnd = g.through ? (top ? -1 : T + 1) : end[2];
            moves.push({ op: oi, k: 'line', face: top ? 'top' : 'bottom', a: [g.p[0], g.p[1], g.p[2]], b: [g.p[0], g.p[1], zEnd], r: d / 2, dur: .3 });
            if (!inside(g.p[0], g.p[1], 0)) say('erreur', oi, 'Perçage hors du panneau (X ' + F(g.p[0]) + ', Y ' + F(g.p[1]) + ')');
            else if (!inside(g.p[0], g.p[1], -d / 2)) say('attention', oi, 'Perçage Ø' + F(d) + ' à cheval sur le bord du panneau');
            if (!g.through) {
              const rest = top ? end[2] : T - end[2];
              if (rest < -.01) say('attention', oi, 'Descend ' + F(-rest) + ' mm au-delà du panneau');
              else if (rest > .01 && rest < 2) say('attention', oi, 'Il ne reste que ' + F(rest) + ' mm sous le perçage');
            }
          } else {
            moves.push({ op: oi, k: 'cyl', a: g.p.slice(), b: end, u, r: d / 2, dur: .4 });
            if (Math.abs(u[2]) < 1e-4) {
              const lo = g.p[2] - d / 2, hi = T - g.p[2] - d / 2;
              if (lo < -.01 || hi < -.01) say('erreur', oi, 'Le perçage de chant Ø' + F(d) + ' déborde de l\'épaisseur (Z ' + F(g.p[2]) + ')');
              else if (Math.min(lo, hi) < 1.5) say('attention', oi, 'Seulement ' + F(Math.min(lo, hi)) + ' mm de matière au-dessus ou au-dessous du perçage de chant');
              if (!inside(end[0], end[1], .01)) say('attention', oi, 'Le perçage de chant finit hors du panneau : vérifier le sens et la profondeur');
            }
          }
        } else if (g.k === 'path') {
          let d = diaOf(g); if (!d) { noTool = true; d = 10; }
          let pts = g.pts; g.d = d;
          if (g.comp) {
            const o = CNC.offset(pts, d / 2, g.comp); pts = o.pts;
            if (o.bad) say('erreur', oi, 'Un angle ou un rayon intérieur est plus petit que l\'outil Ø' + F(d));
          }
          let low = Infinity, len = 0, touch = false;
          const face = g.face || 'top';
          const deep = z => face === 'top' ? z : T - z;
          moves.push({ op: oi, k: 'line', face, a: [pts[0][0], pts[0][1], face === 'top' ? Math.max(T, pts[0][2]) : Math.min(0, pts[0][2])], b: pts[0], r: d / 2, dur: .15, lead: true });
          for (let i = 0; i < pts.length; i++) {
            low = Math.min(low, deep(pts[i][2])); if (inside(pts[i][0], pts[i][1], d / 2)) touch = true;
            if (i) {
              const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]); len += l;
              if (l > 1e-7) moves.push({ op: oi, k: 'line', face, a: pts[i - 1], b: pts[i], r: d / 2, dur: l / 250 });
              if (!touch && g.pts.length === 2) touch = CNC.crosses(pts[i - 1], pts[i], S);
            }
          }
          if (!touch) say('attention', oi, 'Le trajet ne touche pas le panneau');
          if (low >= T - .001) say('info', oi, 'L\'outil reste au-dessus du panneau : aucune matière enlevée');
          if (low < -.01) say(low < -5 ? 'attention' : 'info', oi, 'Le fraisage descend ' + F(-low) + ' mm sous le panneau (martyr, ventouses ?)');
        } else if (g.k === 'area') {
          const c = [0, 0]; g.poly.forEach(p => { c[0] += p[0] / g.poly.length; c[1] += p[1] / g.poly.length; });
          const face = g.face || 'top';
          moves.push({ op: oi, k: 'area', face, poly: g.poly, a: [c[0], c[1], face === 'top' ? T : 0], b: [c[0], c[1], g.z], r: (g.dia || tools[op.tool] || 8) / 2, dur: .8 });
          const rest = face === 'top' ? g.z : T - g.z;
          if (rest < -.01) say('attention', oi, 'Descend ' + F(-rest) + ' mm au-delà du panneau');
          if (!g.poly.some(p => inside(p[0], p[1], .01)) && !inside(c[0], c[1], 0)) say('erreur', oi, 'Usinage hors du panneau');
        }
      }
      if (noTool) say('attention', oi, 'Diamètre de l\'outil ' + (op.tool || '?') + ' inconnu : valeur provisoire utilisée. À saisir dans « Outils »');
      op.last = moves.length;
    });
    let t = 0; moves.forEach(m => { m.t0 = t; t += m.dur; m.t1 = t; });
    const rank = { erreur: 0, attention: 1, info: 2 }; checks.sort((a, b) => rank[a.lvl] - rank[b.lvl] || a.op - b.op);
    return { moves, checks, total: t, unknown: [...unknown] };
  };
  CNC.crosses = (a, b, S) => { for (let k = 0; k <= 40; k++) { const x = a[0] + (b[0] - a[0]) * k / 40, y = a[1] + (b[1] - a[1]) * k / 40; if (x >= S.x0 && x <= S.x1 && y >= S.y0 && y <= S.y1) return true; } return false; };
  CNC.lineAt = text => { const nl = []; for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) nl.push(i); return p => { let a = 0, b = nl.length; while (a < b) { const m = a + b >> 1; if (nl[m] < p) a = m + 1; else b = m; } return a + 1; }; };
})(typeof globalThis !== 'undefined' ? globalThis : window);
