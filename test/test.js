// Tests de géométrie : node test/test.js
const fs = require('fs'),
  vm = require('vm'),
  path = require('path'),
  assert = require('assert');
for (const f of [
  'core.js',
  'simulation.js',
  'controls.js',
  'connectors/woodwop.js',
  'connectors/biesse.js',
  'connectors/scm.js',
  'connectors/gcode.js',
  '../test/samples.js'
])
  vm.runInThisContext(fs.readFileSync(path.join(__dirname, '../app', f), 'utf8'), f);
const near = (a, b, m) => assert(Math.abs(a - b) < 0.02, `${m}: ${a} au lieu de ${b}`);
let n = 0;
const ok = (m, f) => {
  f();
  n++;
  console.log('ok  ' + m);
};
ok('formules', () => {
  const g = CNC.scope({ l: '600', a: 'l/2-3*(2+1)', b: 'IF l>500 THEN 7 ELSE 8', L: '10' });
  near(g('a'), 291, 'a');
  near(g('b'), 7, 'b');
  near(g('L'), 10, 'casse');
  near(CNC.evaluate('-2^2+SIN(30)*2'), -3, 'priorités');
  near(CNC.evaluate('10 MOD 4'), 2, 'mod');
  assert.throws(() => CNC.evaluate('zz+1', g));
  assert.throws(() => CNC.scope({ x: 'y', y: 'x' })('x'));
});
ok('arc et rayon', () => {
  const c = CNC.centerFromR([10, 0], [0, 10], 10, true, false);
  near(c[0], 0, 'cx');
  near(c[1], 0, 'cy');
  const p = CNC.arc([10, 0, 0], [0, 10, 0], [0, 0], true);
  assert(p.every(q => Math.abs(Math.hypot(q[0], q[1]) - 10) < 1e-6));
  const d = CNC.centerFromR([10, 0], [0, 10], 10, true, true);
  near(d[0], 10, 'grand cx');
  near(d[1], 10, 'grand cy');
});
ok('correction de rayon', () => {
  const sq = [
    [0, 0, 0],
    [100, 0, 0],
    [100, 50, 0],
    [0, 50, 0],
    [0, 0, 0]
  ];
  const i = CNC.offset(sq, 5, 1);
  near(i.pts[1][0], 95, 'int x');
  near(i.pts[1][1], 5, 'int y');
  assert(!i.bad);
  const e = CNC.offset(sq, 5, -1);
  near(Math.min(...e.pts.map(p => p[1])), -5, 'ext');
  assert(
    CNC.offset(
      [
        [0, 0, 0],
        [4, 0, 0],
        [4, 40, 0],
        [0, 40, 0]
      ],
      5,
      1
    ).bad
  );
});
const run = k => {
  const s = CNC.samples[k],
    c = CNC.detect(s.text, s.name);
  assert.equal(c.id, k);
  const j = c.parse(s.text, s);
  return { j, b: CNC.build(j, s.tools) };
};
ok('woodWOP', () => {
  const { j, b } = run('woodwop');
  near(j.stock.x0, -5, 'brut');
  near(j.stock.x1, 725, 'brut');
  assert.equal(j.ops.length, 10);
  const h = j.ops[2].geo;
  assert.equal(h.length, 10);
  near(h[9].p[0], 64 + 288, '10e trou');
  near(h[0].p[2] - h[0].depth, 6, 'fond');
  const c = j.ops[8].geo[1];
  near(c.p[1], 188, 'chant y');
  near(c.p[2], 9.5, 'chant z');
  assert.deepEqual(
    j.ops[9].geo[0].dir.map(v => v + 0),
    [-1, 0, 0]
  );
  assert.deepEqual(
    b.checks.filter(c => c.lvl !== 'info').map(c => c.msg),
    []
  );
  const p = b.moves.filter(m => m.op === 0 && /^fraisage/.test(m.note));
  near(Math.min(...p.map(m => m.b[1])), -8, 'fraise extérieure');
  near(Math.max(...p.map(m => m.b[0])), 728, 'fraise extérieure x');
});
ok('woodWOP : repères, macro inconnue, condition', () => {
  const t = `[H\nVERSION="4.0"\n<100 \\WerkStck\\\nLA="500"\nBR="300"\nDI="20"\n<102 \\BohrVert\\\nXA="50"\nYA="40"\nBM="LS"\nTI="10"\nDU="8"\nKO="2"\n<102 \\BohrVert\\\nXA="50"\nYA="40"\nBM="LS"\nTI="10"\nDU="8"\n??="LA<100"\n<102 \\BohrVert\\\nXA="900"\nYA="40"\nBM="LS"\nTI="19"\nDU="8"\n<139 \\Komponente\\\nIN="x.mpr"\n<102 \\BohrVert\\\nXA="zz"\nYA="40"\nTI="3"\nDU="8"\n!`;
  const j = CNC.detect(t, 'a.mpr').parse(t),
    b = CNC.build(j, {});
  near(j.ops[0].geo[0].p[0], 450, 'KO2 x');
  near(j.ops[0].geo[0].p[1], 260, 'KO2 y');
  assert(j.ops[1].off);
  assert(b.checks.some(c => /hors du panneau/.test(c.msg)));
  assert(b.checks.some(c => /Composant/.test(c.msg)));
  assert(b.checks.some(c => /variable inconnue : zz/.test(c.msg)));
  assert(!b.moves.some(m => m.op === 1));
});
ok('woodWOP : arrondi KR', () => {
  const t = `[H\nVERSION="4.0"\n]1\n$E0\nKP\nX=0\nY=0\nZ=0\nKO=00\n$E1\nKL\nX=100\nY=0\n$E2\nKR\nR=10\n$E3\nKL\nX=100\nY=80\n<100 \\WerkStck\\\nLA="200"\nBR="100"\nDI="20"\n<105 \\Konturfraesen\\\nEA="1:0"\nEE="1:3"\nRK="NOWRK"\nTNO="7"\nZA="5"\n!`;
  const j = CNC.detect(t).parse(t),
    p = j.ops[0].geo[0].pts;
  near(p[1][0], 90, 'début');
  const m = p.find(q => q[0] > 96 && q[0] < 98);
  near(Math.hypot(m[0] - 90, m[1] - 10), 10, 'rayon');
  near(p[p.length - 1][1], 80, 'fin');
  near(p[0][2], 5, 'z');
  assert(CNC.build(j, {}).checks.some(c => /outil 7 inconnu/.test(c.msg)));
});
ok('Biesse', () => {
  const { j, b } = run('biesse');
  near(j.ops[0].geo[0].p[1], 363, 'coin 1 arrière');
  near(j.ops[1].geo[0].p[1], 320, 'face 1');
  near(j.ops[1].geo[0].p[2], 9, 'z');
  const x = Math.max(...b.moves.filter(m => m.op === 2).map(m => m.b[0]));
  near(x, 534, 'arc vers la droite, outil dedans');
  assert.equal(b.checks.filter(c => c.lvl === 'erreur').length, 0);
});
ok('SCM', () => {
  const { j, b } = run('scm');
  assert.equal(j.ops.length, 5);
  near(j.ops[3].geo[0].p[1], 80, 'chant');
  near(Math.max(...b.moves.filter(m => m.op === 2).map(m => m.b[0])), 545, 'gauche = dedans');
});
ok('G-code', () => {
  const { j, b } = run('gcode');
  assert.equal(j.ops.filter(o => o.kind === 'percage').length, 4);
  const p = j.ops[0].geo[0].pts;
  near(Math.max(...p.map(q => q[0])), 405, 'arc');
  near(Math.min(...p.map(q => q[2])), 12, 'fond');
  const h = j.ops[1].geo[0].pts;
  near(Math.min(...h.map(q => q[0])), 140, 'cercle complet');
});
ok('G-code : rapide dans la matière', () => {
  const t = 'G21 G90\nG0 X10 Y10 Z5\nG1 Z-5\nG0 X50\nG1 X60\nG1 X70\n';
  const j = CNC.connectors[3].parse(t, { stock: { l: 100, b: 100, t: 19 }, zero: 'dessus' });
  assert(CNC.build(j, {}).checks.some(c => /rapide G0/.test(c.msg)));
});
ok('woodWOP : rainure sans nom de macro (PointLine)', () => {
  const t =
    '[H\nVERSION="4.0"\n<100 \\WerkStck\\\nLA="500"\nBR="300"\nDI="19"\n<109\nMNM="Rainure"\nXA="0"\nYA="290"\nXE="500"\nYE="290"\nNB="9"\nTI="6"\nTV="2"\nRK="WRKR"\n!';
  const j = CNC.detect(t, 'a.mpr').parse(t);
  assert.equal(j.ops.length, 1);
  const y = j.ops[0].geo[0].poly.map(p => p[1]);
  near(Math.min(...y), 281, 'y');
  near(j.ops[0].geo[0].z, 13, 'fond');
  const m = CNC.build(j, {}).moves.filter(m => m.k === 'slot');
  assert.equal(m.length, 2);
  near(m[0].b[2], 17, 'incision');
  near(m[1].b[2], 13, 'sciage');
});
ok('poche : parcours complet, sans reste ni débordement', () => {
  for (const [l, b, rd, d, xy, zt] of [
    [150, 70, 8, 8, 80, 0],
    [60, 60, 10, 20, 100, 3],
    [200, 20, 10, 16, 50, 0],
    [40, 40, 0, 12, 90, 5]
  ]) {
    const r = CNC.pocket({ l, b, rd, xy, zt, depth: 10, top: 19, ccw: true, map: (x, y) => [x, y] }, d);
    const D = (p, a, c) => {
      const u = c[0] - a[0],
        v = c[1] - a[1],
        q = u * u + v * v,
        t = q ? Math.max(0, Math.min(1, ((p[0] - a[0]) * u + (p[1] - a[1]) * v) / q)) : 0;
      return Math.hypot(p[0] - a[0] - u * t, p[1] - a[1] - v * t);
    };
    const last = r.filter(s => s.pass === r[r.length - 1].pass);
    near(last[0].z, 9, 'fond');
    const S = [];
    last.forEach(s =>
      s.pts.forEach((p, i) => {
        assert(Math.abs(p[0]) <= l / 2 - d / 2 + 1e-6 && Math.abs(p[1]) <= b / 2 - d / 2 + 1e-6, 'débordement');
        if (i) S.push([s.pts[i - 1], p]);
      })
    );
    if (!S.length) S.push([last[0].pts[0], last[0].pts[0]]);
    const c = Math.max(rd, d / 2);
    for (let x = -l / 2 + 0.3; x < l / 2; x += 0.7)
      for (let y = -b / 2 + 0.3; y < b / 2; y += 0.7) {
        const ex = Math.abs(x) - (l / 2 - c),
          ey = Math.abs(y) - (b / 2 - c);
        if (ex > 0 && ey > 0 && Math.hypot(ex, ey) > c - 0.1) continue;
        assert(
          S.some(s => D([x, y], ...s) <= d / 2 + 0.05),
          `reste en ${x.toFixed(1)},${y.toFixed(1)} (${l}x${b} Ø${d})`
        );
      }
  }
  assert.equal(CNC.pocket({ l: 10, b: 10, top: 19, depth: 5, map: (x, y) => [x, y] }, 12), null);
});
ok('étapes : temps continu, début de chaque usinage connu', () => {
  for (const k in CNC.samples) {
    const { j, b } = run(k);
    j.ops.forEach(o => assert(o.t0 >= 0));
    b.moves.forEach((m, i) =>
      assert(m.dur > 0 && [...m.a, ...m.b].every(isFinite) && (!i || Math.abs(m.t0 - b.moves[i - 1].t1) < 1e-9))
    );
  }
});
ok('chutes : angle et îlot tombent, la pièce reste', () => {
  const { j, b } = run('woodwop');
  const d = b.moves.filter(m => m.k === 'drop');
  assert.equal(d.length, 2);
  const box = r => [Math.min(...r.map(q => q[0])), Math.min(...r.map(q => q[1]))];
  assert.equal(d[0].op, 0);
  assert(box(d[0].rects)[0] > 690 && box(d[0].rects)[1] > 390, 'angle');
  assert.equal(d[1].op, 1);
  assert(box(d[1].rects)[0] > 400, 'îlot');
});
ok('angle arrondi : rayon exact et tangent', () => {
  const { j, b } = run('woodwop');
  const c = [660, 360],
    p = j.ops[0].geo[0].pts.filter(q => q[0] >= 660 - 1e-6 && q[1] >= 360 - 1e-6);
  assert(p.length > 5);
  p.forEach(q => near(Math.hypot(q[0] - c[0], q[1] - c[1]), 60, 'rayon pièce'));
  const t = b.moves.filter(m => m.op === 0 && !m.lead && m.b[0] > 660.01 && m.b[1] > 360.01);
  t.forEach(m => near(Math.hypot(m.b[0] - c[0], m.b[1] - c[1]), 68, 'centre de fraise'));
});
ok('composants : supposé, fourni, intégré', () => {
  const main =
    '[H\nVERSION="4.0"\n[001\nL="500"\nB="300"\nD="19"\n<100 \\WerkStck\\\nLA="L"\nBR="B"\nDI="D"\nAX="4"\nAY="4"\nFNX="2"\nFNY="2"\n<139 \\Komponente\\\nIN="format_r.mpr"\nXA="0"\nYA="0"\nVA="Werkzeug 101"\nVA="ZMass -2.0"\n<102 \\BohrVert\\\nXA="50"\nYA="50"\nBM="LS"\nTI="5"\nDU="5"\n!\n';
  const comp =
    '[H\nVERSION="4.0"\n[001\nL="100"\nB="100"\nD="10"\nWerkzeug="1"\nZMass="0"\n]1\n$E0\nKP\nX=0\nY=B/2\nZ=0\nKO=00\n$E1\nKL\nX=0\nY=B\n$E2\nKL\nX=L\nY=B\n<100 \\WerkStck\\\nLA="L"\nBR="B"\nDI="D"\n<105 \\Konturfraesen\\\nEA="1:0"\nEE="1:2"\nRK="WRKL"\nTNO="Werkzeug"\nZA="ZMass"\n!\n';
  const C = CNC.connectors[0];
  const j = C.parse(main);
  assert.equal(j.ops.length, 2);
  assert(j.ops[0].assumed && j.ops[0].missing === 'format_r.mpr');
  near(j.stock.x1, 502, 'brut');
  assert.equal(j.ops[0].tool, '101');
  for (const k of [C.parse(main, { components: { 'FORMAT_R.mpr': comp } }), C.parse(main + comp)]) {
    assert.equal(k.ops.length, 2);
    assert(!k.ops[0].assumed);
    assert.equal(k.ops[0].tool, '101');
    const p = k.ops[0].geo[0].pts;
    near(p[0][1], 150, 'B transmis');
    near(p[2][0], 500, 'L transmis');
    near(p[2][2], -2, 'ZMass transmis');
  }
  const b = CNC.build(j, { 101: 16 });
  assert(b.moves.some(m => m.op === 0 && m.k === 'line'));
  assert(b.checks.some(c => /SUPPOSÉ/.test(c.msg)));
});
ok('vitesses et collisions', () => {
  const st = () => {
    const j = CNC.newJob();
    j.stock = { x0: -2, y0: -2, x1: 402, y1: 302, t: 19 };
    j.fin = { x0: 0, y0: 0, x1: 400, y1: 300, t: 19 };
    return j;
  };
  const op = (kind, geo, o) => ({ name: kind, kind, geo, tool: '', line: 1, end: 1, ...o });
  const V = (x, y, d, dia) => ({ k: 'hole', p: [x, y, 19], dir: [0, 0, -1], depth: d, dia });
  const H = (y, d, dia, z) => ({ k: 'hole', p: [0, y, z || 9.5], dir: [1, 0, 0], depth: d, dia });
  const cal = op(
    'fraisage',
    [
      {
        k: 'path',
        pts: [
          [200, 0, -2],
          [400, 0, -2],
          [400, 300, -2],
          [0, 300, -2],
          [0, 0, -2],
          [200, 0, -2]
        ],
        comp: -1,
        lead: { a: 'TAN', e: 'TAN' }
      }
    ],
    { tool: '9', feed: 6 }
  );
  const slot = (y, z) => ({
    k: 'area',
    z,
    dia: 8,
    slot: true,
    poly: [
      [0, y],
      [400, y],
      [400, y + 8],
      [0, y + 8]
    ]
  });
  const run = (ops, p, t) => {
    const j = st();
    j.ops = ops.map(o => ({ ...o, geo: o.geo.map(g => ({ ...g })) }));
    return [CNC.build(j, t || { 9: 16 }, p || {}), j];
  };
  const has = (b, re, l) => b.checks.some(c => re.test(c.msg) && (!l || c.lvl === l));
  let [b, j] = run([cal, op('chant', [H(50, 30, 8)]), op('percage', [V(20, 50, 12, 5)])]);
  assert(has(b, /se rejoignent/, 'erreur'));
  assert(!has(b, /avant le calibrage/));
  assert.deepEqual(j.ops[0].calib, [2, 2, 2, 2]);
  const c = b.moves.filter(m => m.op === 0 && m.k === 'line' && !m.lead);
  const l = c.reduce((s, m) => s + Math.hypot(m.b[0] - m.a[0], m.b[1] - m.a[1]), 0);
  const t = c.reduce((s, m) => s + m.dur, 0);
  near((l / t) * 0.06, 6, 'avance réelle', 0.05);
  assert(c[0].a[1] < -2 - 8, 'entrée hors du brut');
  [b] = run([cal, op('chant', [H(50, 30, 8)]), op('percage', [V(60, 50, 12, 5)])]);
  assert(!has(b, /rejoignent|matière avec/));
  [b] = run([op('chant', [H(50, 30, 8)]), cal]);
  assert(has(b, /avant le calibrage/, 'erreur'));
  [b] = run([op('chant', [H(50, 30, 8)])]);
  assert(has(b, /aucun usinage ne calibre/, 'erreur'));
  [b] = run([cal, op('chant', [H(50, 30, 8)]), op('rainure', [slot(46, 13)])]);
  assert(has(b, /débouche dans la rainure/, 'erreur'));
  [b] = run([cal, op('chant', [H(50, 30, 8, 6)]), op('rainure', [slot(46, 13)])]);
  assert(!has(b, /débouche/));
  [b] = run([cal, op('percage', [V(90, 90, 5, 5), V(90, 90, 5, 5), V(93, 90, 5, 5)])]);
  assert(has(b, /en double/) && has(b, /Chevauche/));
  [b] = run([cal], { 9: { l: 18 } });
  assert(has(b, /COLLISION du porte-outil/, 'erreur'));
  [b] = run([cal], { 9: { l: 40 } });
  assert(!has(b, /porte-outil/));
  [b] = run([cal], { 9: { f: 12, s: 18000 } });
  near(b.moves.find(m => /^fraisage/.test(m.note)).dur, (200 * 0.06) / 6, 'fichier prioritaire', 0.2);
  [b] = run([op('percage', [V(50, 50, 5, 8)], { tool: '2' })], {}, { 2: 5 });
  assert(has(b, /demande Ø8/, 'erreur'));
});
ok('woodWOP : vitesses lues', () => {
  const f = x =>
    CNC.connectors[0].parse(
      '[H\nVERSION="4.0"\n<100 \\WerkStck\\\nLA="500"\nBR="300"\nDI="19"\n<102 \\BohrVert\\\nXA="50"\nYA="50"\nBM="LS"\nTI="5"\nDU="5"\n' +
        x +
        '\n!\n'
    ).ops[0];
  assert.equal(f('S_="2"').spin, 'rapide');
  assert.equal(f('S_="0"').spin, 'lente');
  assert.equal(f('F_="4"').feed, 4);
  assert.equal(f('F_="3000"').feed, 3);
  assert.equal(f('F_="STANDARD"').feed, 0);
  assert.equal(f('').spin, undefined);
});
ok('woodWOP : code traduit', () => {
  const x = CNC.connectors[0].explain([
    '[H',
    'VERSION="4.0"',
    '<100 \\WerkStck\\',
    'AX="4.00"',
    '<102 \\BohrVert\\',
    'S_="2"',
    'TNO="1010"',
    'BM="LS"',
    'ASG="2"',
    '<103 \\BohrHoriz\\',
    'DU="8.00"',
    '<109',
    'NB="9.00"',
    'MV="GL"',
    'F_="STANDARD"',
    '!'
  ]);
  assert.equal(x[2], 'Pièce');
  assert(/surcote/.test(x[3]));
  assert.equal(x[5], 'rotation rapide');
  assert.equal(x[6], 'outil n° 1010');
  assert.equal(x[7], 'trou borgne');
  assert.equal(x[8], '');
  assert(/diamètre : 8/.test(x[10]));
  assert.equal(x[11], 'Rainure / sciage');
  assert(/9.00 mm/.test(x[12]));
  assert.equal(x[13], 'incision en avalant');
  assert(/base d'outils/.test(x[14]));
});
ok('PointLine : contours, double $E0, pièce retournée', () => {
  const H = '[H\nVERSION="4.0"\n_BSZ="40"\n<100 \\WerkStck\\\nLA="1000"\nBR="500"\nDI="40"\n';
  const K =
    ']1\n$E0\nKP Kommentar;\nX=152\nY=245\nZ=0\nKO=0\n$E0\nKL\nX=152\nY=410\n$E1\nKA\nX=142\nY=420\nZ=0\nR=10\nDS=1\n$E2\nKL\nX=90\nY=420\n$E3\nKL\nX=90\nY=245\n$E4\nKL\nX=152\nY=245\n<105 \\Contour\\\nEA="1:0"\nEE="1:5"\nRK="WRKL"\nZA="-2"\nTNO="101"\n';
  const P =
    '<112 \\Pocket\\\nT_=""\nKO="1"\nXA="80"\nYA="245"\nZA="_BSZ"\nLA="350"\nBR="20"\nRD="10"\nWI="270"\nTI="29"\nZT="11"\nDS="1"\n';
  const S = '<117 \\NCStop\\\nKM="Flip the workpiece"\n';
  const j = CNC.connectors[0].parse(H + K + S + P + '!\n');
  assert.deepEqual(
    j.ops.filter(o => o.unsupported).map(o => o.name),
    []
  );
  const p = j.ops[0].geo[0].pts;
  near(p[0][0], 152, 'départ x');
  near(p[0][1], 245, 'départ y');
  near(p[p.length - 1][0], 152, 'fermé');
  assert(p.length > 8, 'arc présent');
  assert(j.ops[1].stop && /Retourner/.test(j.ops[1].name) && j.ops[1].turn === 'x');
  const g = j.ops[2].geo[0],
    X = g.poly.map(q => q[0]);
  assert.equal(g.face, 'bottom');
  near(Math.min(...X), 70, 'poche x0');
  near(Math.max(...X), 90, 'poche x1');
  near(g.z, 29, 'fond depuis dessous');
  const y = CNC.connectors[0].parse(H + S + P.replace('KO="1"', 'KO="3"') + '!\n');
  assert.equal(y.ops[0].turn, 'y');
  near(y.ops[1].geo[0].poly.reduce((a, q) => a + q[1], 0) / y.ops[1].geo[0].poly.length, 245, 'zéro derrière');
  const b = CNC.build(j, { 101: 16 }),
    fl = b.moves.find(q => q.k === 'flip');
  assert(fl && fl.turn === 'x');
  near(b.total - b.cycle, 3, 'geste manuel');
  assert(
    b.moves.some(q => /ouverture.* Z 11$/.test(q.note)),
    'Z vu de la machine'
  );
  const m = b.moves.filter(m => m.op === 2 && m.k === 'line');
  assert(m.every(q => q.face === 'bottom'));
  near(Math.max(...m.map(q => q.b[2])), 29, 'profondeur');
  assert(Math.min(...m.map(q => q.b[2])) >= 0);
  assert(m.every(q => q.b[0] >= 70 - 0.01 && q.b[0] <= 90.01));
});
ok('Clamex sur chant', () => {
  const f = (y, a, x) =>
    CNC.connectors[0].parse(
      '[H\nVERSION="4.0"\n<100 \\WerkStck\\\nLA="1000"\nBR="500"\nDI="40"\n<139 \\Komponente\\\nIN="assemblages\\Clamex\\Lamello_4s_45.mpr"\nMNM="Clamex"\nXA="0"\nYA="0"\nKO="0"\nVA="X 300"\nVA="Y ' +
        y +
        '"\nVA="A 9.5"\nVA="Angle ' +
        (x || 90) +
        '"\nVA="XY_Angle ' +
        a +
        '"\nVA="P10 0"\nVA="P14 1"\n!\n'
    );
  for (const [y, a, s] of [
    [0, 0, 1],
    [500, 180, -1]
  ]) {
    const j = f(y, a),
      b = CNC.build(j, {}),
      m = b.moves.find(q => q.k === 'slit');
    assert(j.ops[0].assumed);
    near(m.p[1], y, 'bord');
    near(m.u[1], s, 'vers le bois');
    near(m.b[1], y + s * (14 - 50.2), 'centre du disque');
    near(m.b[2], 9.5, 'hauteur');
    near(j.ops[0].depth, 14, 'profondeur');
  }
  assert(f(250, 0).ops[0].unsupported);
  assert(f(0, 0, 45).ops[0].unsupported);
});
ok('machine Raboud et format par défaut', () => {
  require('../app/machines.js');
  const T = { 1: 4.5, 2: 3, 1001: 35, 1002: 8, 1003: 2, 1004: 25, 1007: 15, 1009: 10, 1010: 5, 4100: 250 };
  let m = CNC.seedMachines({ prof: 'Ma CNC', profiles: { 'Ma CNC': {} } });
  assert.equal(m.prof, 'Raboud');
  assert.deepEqual(m.profiles, { Raboud: T });
  m = CNC.seedMachines({
    prof: 'Ma CNC',
    profiles: { 'Ma CNC': { 101: 16, 2: 5 } },
    params: { 'Ma CNC': { 101: { f: 8 } } }
  });
  assert.equal(m.profiles.Raboud[101], 16);
  assert.equal(m.profiles.Raboud[2], 3);
  assert.equal(m.params.Raboud[101].f, 8);
  assert.equal(m.profiles['Ma CNC'][2], 5);
  m.profiles.Raboud[2] = 3.2;
  m.prof = 'Ma CNC';
  m = CNC.seedMachines(JSON.parse(JSON.stringify(m)));
  assert.equal(m.profiles.Raboud[2], 3.2, 'saisie gardée');
  assert.equal(m.prof, 'Ma CNC', 'choix gardé');
  for (const k in CNC.samples)
    assert.equal(CNC.pickFormat(CNC.samples[k].text, CNC.samples[k].name, 'woodwop').id, k, k);
});
ok('comparaison STEP : pièce fictive', () => {
  require('../app/step.js');
  /* Petit STEP écrit ici : panneau 400 x 300 x 19 posé debout, trou traversant Ø10 (60,50), trou de chant Ø8 prof. 30, battue 20 x 8 sur le bord gauche. */
  const L = 400,
    B = 300,
    T = 19,
    out = [];
  let id = 0;
  const e = t => {
    out.push('#' + ++id + ' = ' + t + ';');
    return id;
  };
  const n = v => {
    const q = v.toFixed(6);
    return q;
  };
  const m = p => [p[2] + 7, p[1] - 3, -p[0] + 90];
  const md = p => [p[2], p[1], -p[0]];
  const P = p => e("CARTESIAN_POINT('',(" + m(p).map(n) + '))');
  const D = p => e("DIRECTION('',(" + md(p).map(n) + '))');
  const V = p => e("VERTEX_POINT('',#" + P(p) + ')');
  const A = (o, z, x) => {
    const a = P(o),
      b = D(z),
      c = D(x);
    return e("AXIS2_PLACEMENT_3D('',#" + a + ',#' + b + ',#' + c + ')');
  };
  const oe = c => e("ORIENTED_EDGE('',*,*,#" + c + ',.T.)');
  const loop = E => {
    const l = e("EDGE_LOOP('',(" + E.map(x => '#' + oe(x)) + '))');
    return e("FACE_BOUND('',#" + l + ',.T.)');
  };
  const line = (a, b) => {
    const d = b.map((v, i) => v - a[i]),
      v = e("VECTOR('',#" + D(d) + ',1.)'),
      c = e("LINE('',#" + P(a) + ',#' + v + ')'),
      x = V(a),
      y = V(b);
    return e("EDGE_CURVE('',#" + x + ',#' + y + ',#' + c + ',.T.)');
  };
  const poly = Q => loop(Q.map((p, i) => line(p, Q[(i + 1) % Q.length])));
  const circ = (o, z, x, r) => {
    const a = A(o, z, x),
      c = e("CIRCLE('',#" + a + ',' + n(r) + ')'),
      v = V(o.map((w, i) => w + x[i] * r));
    return e("EDGE_CURVE('',#" + v + ',#' + v + ',#' + c + ',.T.)');
  };
  const face = (b, o, z, x) => {
    const pl = e("PLANE('',#" + A(o, z, x) + ')');
    return e("ADVANCED_FACE('',(" + b.map(i => '#' + i) + '),#' + pl + ',.T.)');
  };
  const cyl = (o, z, x, r, l) => {
    const a = circ(o, z, x, r);
    const b = circ(
      o.map((w, i) => w + z[i] * l),
      z,
      x,
      r
    );
    const s = e("CYLINDRICAL_SURFACE('',#" + A(o, z, x) + ',' + n(r) + ')');
    const q = loop([a]);
    const w = loop([b]);
    return e("ADVANCED_FACE('',(#" + q + ',#' + w + '),#' + s + ',.F.)');
  };
  const X = [1, 0, 0];
  const Y = [0, 1, 0];
  const Z = [0, 0, 1];
  const h = T - 8;
  const F = [
    face(
      [
        poly([
          [20, 0, T],
          [L, 0, T],
          [L, B, T],
          [20, B, T]
        ]),
        loop([circ([60, 50, T], Z, X, 5)])
      ],
      [0, 0, T],
      Z,
      X
    ),
    face(
      [
        poly([
          [0, 0, h],
          [20, 0, h],
          [20, B, h],
          [0, B, h]
        ])
      ],
      [0, 0, h],
      Z,
      X
    ),
    face(
      [
        poly([
          [0, 0, 0],
          [L, 0, 0],
          [L, B, 0],
          [0, B, 0]
        ]),
        loop([circ([60, 50, 0], Z, X, 5)])
      ],
      [0, 0, 0],
      [0, 0, -1],
      X
    ),
    face(
      [
        poly([
          [0, 0, 0],
          [0, B, 0],
          [0, B, h],
          [0, 0, h]
        ])
      ],
      [0, 0, 0],
      [-1, 0, 0],
      Y
    ),
    face(
      [
        poly([
          [L, 0, 0],
          [L, B, 0],
          [L, B, T],
          [L, 0, T]
        ])
      ],
      [L, 0, 0],
      X,
      Y
    ),
    cyl([60, 50, 0], Z, X, 5, T),
    cyl([L - 30, 150, 9.5], X, Y, 4, 30)
  ];
  const sh = e("CLOSED_SHELL('',(" + F.map(i => '#' + i) + '))');
  e("MANIFOLD_SOLID_BREP('l''essai; 1',#" + sh + ')');
  const sol = CNC.readStep(
    'ISO-10303-21;\nHEADER;\nENDSEC;\nDATA;\n' + out.join('\n') + '\nENDSEC;\nEND-ISO-10303-21;\n'
  );
  assert.equal(sol.length, 1);
  assert.equal(sol[0].faces.length, 7);
  const H = '[H\nVERSION="4.0"\n<100 \\WerkStck\\\nLA="400"\nBR="300"\nDI="19"\n';
  const hole = '<102 \\BohrVert\\\nXA="60"\nYA="50"\nBM="LSL"\nTI="19"\nDU="10"\n';
  const side = '<103 \\BohrHoriz\\\nXA="400"\nYA="150"\nZA="9.5"\nBM="XM"\nTI="30"\nDU="8"\n';
  const reb = '<109 \\Nuten\\\nXA="0"\nYA="0"\nXE="0"\nYE="300"\nNB="20"\nRK="WRKR"\nTI="8"\nT_="1"\n';
  const go = t => {
    const j = CNC.connectors[0].parse(H + t + '!\n');
    return CNC.compareStep(j, CNC.build(j, {}), sol, {})
      .list.filter(d => d.lvl !== 'info')
      .map(d => d.text);
  };
  assert.deepEqual(go(hole + side + reb), []);
  let r = go(side + reb);
  assert.equal(r.length, 1);
  assert(/manque un trou Ø10 traversant en X 60, Y 50/.test(r[0]));
  r = go(hole + reb);
  assert.equal(r.length, 1);
  assert(/trou Ø8, prof. 30 mm : chant droit, Y 150, Z 9,5/.test(r[0]));
  r = go(hole + side);
  assert.equal(r.length, 1);
  assert(/battue.*20 × 300 mm, prof. 8 mm sur le dessus/.test(r[0]), r[0]);
  r = go(hole + side.replace('30"', '22"') + reb);
  assert(r.length === 1 && /dessin 30 mm, programme 22 mm/.test(r[0]));
  r = go(hole + side + reb + hole.replace('60', '200'));
  assert(r.length === 1 && /En trop/.test(r[0]));
});
ok('fraise déduite des rayons et conseils', () => {
  require('../app/advice.js');
  const H = '[H\nVERSION="4.0"\n<100 \\WerkStck\\\nLA="600"\nBR="400"\nDI="19"\n';
  const K = (r, t) =>
    `]1\n$E0\nKP\nX=200\nY=100\n$E1\nKL\nX=300\nY=100\n$E2\nKR\nR=${r}\n$E3\nKL\nX=300\nY=200\n$E4\nKL\nX=200\nY=200\n<105 \\Konturfraesen\\\nEA="1:0"\nEE="1:4"\nRK="${t}"\nZA="-1"\nTNO="7"\n`;
  const go = (t, T) => {
    const j = CNC.connectors[0].parse(H + t + '!\n');
    return [j, CNC.build(j, T || {})];
  };
  let [j, b] = go(K(10, 'WRKL'));
  assert.equal(j.ops[0].limit, 20);
  assert.equal(j.ops[0].geo[0].d, 20);
  assert(b.checks.some(c => /rayon 10 : fraise de Ø20 au maximum/.test(c.msg)));
  assert(!b.checks.some(c => c.lvl === 'erreur'));
  [j, b] = go(K(10, 'WRKL'), { 7: 25 });
  assert(b.checks.some(c => c.lvl === 'erreur' && /Rayon intérieur de 10 mm : il faut une fraise de Ø20/.test(c.msg)));
  [j, b] = go(K(10, 'WRKR'), { 7: 25 });
  assert.equal(j.ops[0].limit, Infinity, 'côté extérieur');
  [j, b] = go('<112 \\Tasche\\\nXA="200"\nYA="200"\nLA="350"\nBR="20"\nRD="10"\nTI="8"\nT_=""\n');
  assert.equal(j.ops[0].geo[0].d, 20);
  assert(
    b.moves.filter(m => m.k === 'line').every(m => Math.abs(m.b[1] - 200) < 0.01),
    'un seul passage au milieu'
  );
  {
    const E =
      ']1\n$E0\nKP\nX=0\nY=8.5\n$E1\nKL\nX=20\nY=8.5\n$E2\nKL\nX=20\nY=0\n<105 \\Konturfraesen\\\nEA="1:0"\nEE="1:2"\nRK="WRKR"\nZA="-2"\nMDA="SEI"\nMDE="SEI_AB"\nTNO="7"\n';
    [j, b] = go(E, { 7: 20 });
    assert(
      b.moves.filter(m => m.k === 'line').every(m => m.b[0] <= 10.01 && m.b[1] <= 0.01),
      'entaille : la fraise reste hors du bois'
    );
    assert(b.checks.some(c => c.lvl === 'attention' && /Segment de 8,5/.test(c.msg)));
    [j, b] = go(K(10, 'WRKL'), { 7: 20 });
    assert(!b.checks.some(c => c.lvl !== 'info'), 'Ø20 dans un rayon de 10 : aucune alerte');
  }
  for (const m of b.checks
    .map(c => c.msg)
    .concat('Il manque un trou Ø10 traversant', "Croise l'étape 3", 'COLLISION du porte-outil : x')) {
    const a = CNC.advice(m);
    assert(a && a.why && a.fix, m);
  }
});
ok("instant exact d'un contrôle", () => {
  const f = x =>
    CNC.connectors[0].parse('[H\nVERSION="4.0"\n<100 \\WerkStck\\\nLA="600"\nBR="400"\nDI="19"\n' + x + '!\n');
  let j = f('<102 \\BohrVert\\\nXA="50"\nYA="50"\nBM="LS"\nTI="12"\nDU="5"\nAN="5"\nAB="100"\nXR="1"\n');
  let b = CNC.build(j, {});
  for (const x of [50, 250, 450]) {
    const t = CNC.timeAt(b, j.ops[0], [x, 50, 19]),
      m = b.moves.find(q => q.t0 <= t + 1e-9 && q.t1 > t + 1e-9);
    near(m.a[0], x, 'trou visé');
  }
  j = f(
    ']1\n$E0\nKP\nX=100\nY=100\n$E1\nKL\nX=300\nY=100\n$E2\nKR\nR=10\n$E3\nKL\nX=300\nY=300\n<105 \\Konturfraesen\\\nEA="1:0"\nEE="1:3"\nRK="WRKL"\nZA="-1"\nTNO="7"\n'
  );
  b = CNC.build(j, { 7: 25 });
  const c = b.checks.find(q => /Rayon intérieur/.test(q.msg));
  assert(Math.hypot(c.p[0] - 300, c.p[1] - 100) < 10, "point sur l'arc");
  const t = CNC.timeAt(b, j.ops[0], c.p),
    m = b.moves.find(q => q.t0 <= t && q.t1 >= t);
  assert(Math.hypot(m.a[0] - 300, m.a[1] - 100) < 30 && t > j.ops[0].t0 + 1, "instant de l'angle");
});
ok('woodWOP : sciage incliné, tête toujours en haut', () => {
  const f = (wi, ya, ye, x) => {
    const j = CNC.connectors[0].parse(
      '[H\nVERSION="4.0"\n<100 \\WerkStck\\\nLA="400"\nBR="300"\nDI="49"\n<124 \\Nut_R\\\nXA="' +
        x +
        '"\nYA="' +
        ya +
        '"\nXE="' +
        x +
        '"\nYE="' +
        ye +
        '"\nZA="49"\nRK="NOWRK"\nWI="' +
        wi +
        '"\nNB="4"\nTV="2"\nZ_="18"\nT_="4100"\n!\n'
    );
    return [j, CNC.build(j, { 4100: 250 })];
  };
  for (const [ya, ye, h] of [
    [395, -95, 1],
    [-95, 395, -1]
  ])
    for (const wi of [70, 20]) {
      const [j, b] = f(wi, ya, ye, 200),
        g = j.ops[0].geo[0],
        m = b.moves.filter(q => q.k === 'bevel');
      near(g.tilt, 20, 'angle');
      near(g.h[0], h, "tête à gauche de l'avance");
      near(g.a[0], 200 - (h * 2) / Math.cos(Math.PI / 9), 'bord fini');
      assert.equal(m.length, 2, 'incision puis coupe');
      near(m[0].a[2], 47, 'incision');
      near(m[1].a[2], 18, 'fond');
      near(m[1].a[0] - g.a[0], h * 31 * Math.tan(Math.PI / 9), 'pied côté tête');
      assert(!b.checks.some(c => /plonge dans le bois/.test(c.msg)));
    }
  assert(f(70, -20, 395, 200)[1].checks.some(c => /plonge dans le bois/.test(c.msg)));
});
ok('sciage incliné : coin tenu, libre, chute de bord', () => {
  const g = (nb, l) => {
    const c = (x, a, b) =>
      `<124 \\Nut_R\\\nXA="${x}"\nYA="${a}"\nXE="${x}"\nYE="${b}"\nZA="49"\nRK="NOWRK"\nWI="70"\nNB="${nb}"\nZ_="18"\nT_="4100"\n`;
    const j = CNC.connectors[0].parse(
      '[H\nVERSION="4.0"\n<100 \\WerkStck\\\nLA="400"\nBR="300"\nDI="49"\n' +
        c(200, 395, -95) +
        c(200 + l, -95, 395) +
        c(5, -95, 395) +
        '!\n'
    );
    return CNC.build(j, { 4100: 250 });
  };
  let b = g(3, 27);
  const w = b.moves.filter(m => m.wedge);
  assert.equal(w.length, 1);
  assert.equal(b.moves.filter(m => m.k === 'loose').length, 1, 'chute du bord');
  assert(b.checks.some(c => /ne tient plus que par/.test(c.msg)));
  b = g(4.4, 25);
  assert.equal(b.moves.filter(m => m.k === 'loose').length, 2, 'coin libre');
  b = g(3, 60);
  assert.equal(b.moves.filter(m => m.wedge).length, 0, 'bois plein entre les deux');
});
require('../app/dom.js');
require('../app/measure.js');
ok('mesure : plans, arêtes, angles et distances', () => {
  const { corner, edge, plane, between } = CNC.measureMath;
  const top = plane([0, 0, 1], [0, 0, 19]);
  const left = plane([-1, 0, 0], [12.5, 0, 0]);
  const front = plane([0, -1, 0], [0, 7.25, 0]);
  corner(top, left, front).forEach((v, i) => near(v, [12.5, 7.25, 19][i], 'angle'));
  assert.equal(corner(top, plane([0, 0, -1], [0, 0, 0]), left), null, 'plans parallèles : pas de point commun');
  const e = edge(top, left, [3, 44, 10]);
  e.p.forEach((v, i) => near(v, [12.5, 44, 19][i], "point de l'arête"));
  near(Math.abs(e.dir[1]), 1, "direction de l'arête");
  const d = between.points({ p: [0, 0, 19] }, { p: [300, 400, 19] });
  near(d.value, 500, 'distance');
  near(d.delta[1], 400, 'écart Y');
  const h = between.planes({ p: [10, 10, 19], n: [0, 0, 1] }, { p: [80, 50, 7], n: [0, 0, 1] });
  assert.equal(h.kind, 'planes');
  near(h.value, 12, 'profondeur entre deux plans');
  near(h.foot[2], 7, 'pied de la cote');
  near(h.delta[2], 12, 'écart Z entre deux plans');
  near(h.delta[0], 0, 'écart X entre deux plans');
  const q = (25.51 * Math.PI) / 180;
  const g = between.planes({ p: [0, 0, 0], n: [Math.cos(q), 0, Math.sin(q)] }, { p: [0, 0, 19], n: [0, 0, 1] });
  near(g.value, 64.49, 'angle entre plans');
  near(g.square, 25.51, "écart à l'équerre");
  const c = CNC.measureMath.circle([15, 20, 3], [10, 25, 3], [5, 20, 3]);
  near(c.r, 5, 'rayon par trois points');
  [10, 20, 3].forEach((v, i) => near(c.c[i], v, 'centre par trois points'));
  assert.equal(CNC.measureMath.circle([0, 0, 0], [1, 1, 0], [2, 2, 0]), null, 'points alignés');
  near(between.three({ p: [10, 0, 0] }, { p: [0, 0, 0] }, { p: [0, 7, 0] }).value, 90, 'angle à trois points');
});
console.log(n + ' tests réussis');
