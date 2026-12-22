/* VisuCNC — interface. Fonctionne dans un navigateur et dans l'application Windows (window.desktop). */
(function () {
  'use strict';
  const $ = i => document.getElementById(i);
  const el = (t, a, ...c) => {
    const e = document.createElement(t);
    for (const k in a || {})
      k === 'text'
        ? (e.textContent = a[k])
        : k.startsWith('on')
          ? e.addEventListener(k.slice(2), a[k])
          : e.setAttribute(k, a[k]);
    e.append(...c.filter(x => x !== null && x !== undefined));
    return e;
  };
  const KEY = 'visucnc.v1';
  const fmt = v => (Math.round(v * 100) / 100).toString().replace('.', ',');
  const num = s => parseFloat(String(s).replace(',', '.'));
  let mem = { prof: 'Ma CNC', profiles: { 'Ma CNC': {} } };
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && s.profiles && s.profiles[s.prof]) mem = s;
  } catch (e) {}
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(mem));
    } catch (e) {}
  };
  let step = null,
    cur = null,
    V = null,
    sel = -1,
    playing = 0,
    aim = -1,
    demoTools = null; // cur = { name, text, conn, job, build, opt }
  let comps = {};
  try {
    comps = JSON.parse(localStorage.getItem('visucnc.composants')) || {};
  } catch (e) {}
  const saveComps = () => {
    try {
      localStorage.setItem('visucnc.composants', JSON.stringify(comps));
    } catch (e) {}
  };
  async function addComps(files) {
    for (const f of files)
      if (/\.mpr$/i.test(f.name) && f.size < 2e6) comps[f.name.toLowerCase()] = decode(await f.arrayBuffer());
    saveComps();
    load(cur.name, cur.text, { keep: true });
  }
  CNC.seedMachines(mem);
  save();
  let demoParams = {};
  const params = () => (demoTools ? demoParams : mem.params[mem.prof] || (mem.params[mem.prof] = {}));
  const dur = s =>
    s < 60
      ? fmt(Math.round(s * 10) / 10) + ' s'
      : Math.floor(s / 60) + ' min ' + String(Math.round(s % 60)).padStart(2, '0');
  const tools = () => demoTools || mem.profiles[mem.prof];
  const kindCss = k => {
    const i = ['percage', 'chant', 'fraisage', 'rainure', 'poche'].indexOf(k);
    const c = V && i >= 0 ? V.colors.kinds[i] : [0.5, 0.5, 0.5];
    return 'rgb(' + c.map(v => Math.round(v * 255)).join(',') + ')';
  };

  try {
    V = new CNC.Viewer($('cv'), labels);
  } catch (e) {
    fail(
      "L'affichage 3D demande WebGL 2. Mettre à jour le pilote graphique ou activer l'accélération matérielle. (" +
        e.message +
        ')'
    );
  }
  function theme() {
    if (!V) return;
    const dark = document.documentElement.dataset.theme
      ? document.documentElement.dataset.theme === 'dark'
      : matchMedia('(prefers-color-scheme:dark)').matches;
    V.colors.line = dark ? [0.05, 0.06, 0.08] : [0.1, 0.1, 0.12];
    V.colors.acc = dark ? [0.35, 0.58, 1] : [0.04, 0.36, 1];
    V.draw();
  }
  matchMedia('(prefers-color-scheme:dark)').addEventListener('change', theme);
  const mo = new MutationObserver(theme);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  theme();
  function labels(v) {
    const pn = $('pin');
    if (pn && pn.at) {
      const q = v.project(pn.at, true);
      pn.style.left = q[0] + 'px';
      pn.style.top = q[1] + 'px';
    }
    document.querySelectorAll('.ax').forEach(a => {
      const i = +a.dataset.i,
        p = [0, 0, 0];
      p[i] = v.axLen * (i === 2 ? 0.8 : 1) * 1.12;
      const q = v.project(p);
      a.style.left = q[0] + 'px';
      a.style.top = q[1] + 'px';
    });
  }
  function pin(p) {
    const e = $('pin');
    e.at = p;
    e.hidden = !p;
    if (p && V) {
      if (V.follow) $('oFol').click();
      V.look(V.world(p), 260);
    }
  }
  function fail(m) {
    $('fail').hidden = !m;
    $('fail').querySelector('p').textContent = m || '';
  }

  /* ---------- Chargement ---------- */
  function decode(buf) {
    const b = new Uint8Array(buf);
    if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(b);
    } catch (e) {
      return new TextDecoder('windows-1252').decode(b);
    }
  }
  function loadBytes(name, buf, keep, near) {
    const head = new Uint8Array(buf.slice ? buf.slice(0, 4000) : buf);
    let zero = 0;
    head.forEach(x => {
      if (x === 0) zero++;
    });
    if (/\.mprxe?$/i.test(name) || (zero > 20 && head[0] !== 0xff)) {
      stop();
      fail(
        /\.mprxe?$/i.test(name)
          ? "Les fichiers MPRX et MPRXE sont dans un format fermé. Dans woodWOP, enregistrer le programme au format .mpr, puis l'ouvrir ici."
          : 'Ce fichier est binaire. VisuCNC lit les programmes CNC au format texte.'
      );
      return;
    }
    load(name, decode(buf), { keep, near });
  }
  function load(name, text, o) {
    o = o || {};
    stop();
    if (!o.keep) step = null;
    if (!o.keep) {
      demoTools = o.tools ? { ...o.tools } : null;
      demoParams = {};
      if (!o.demo) $('demo').value = '';
    }
    const id = $('conn').value,
      conn = o.demo ? CNC.detect(text, name) : CNC.pickFormat(text, name, id);
    if (conn && (id || o.demo) && conn.id !== id) $('conn').value = conn.id; // la liste suit le vrai format du fichier
    if (!conn) {
      fail(
        'Format non reconnu pour « ' +
          name +
          " ». Choisir le format dans la liste en haut. S'il n'y figure pas, un connecteur doit être ajouté."
      );
      return;
    }
    try {
      const opt = o.opt || (o.keep && cur ? cur.opt : {});
      const job = conn.parse(text, { ...opt, components: { ...comps, ...o.near } });
      cur = { name, text, conn, job, opt };
      fail('');
      if (job.toolHints) for (const k in job.toolHints) if (!(tools()[k] > 0)) tools()[k] = job.toolHints[k];
      sel = -1;
      if (V) V.sel = -1;
      rebuild(o.keep);
    } catch (e) {
      fail('« ' + name + ' » (' + conn.nom + ') : ' + e.message);
    }
  }
  function rebuild(keep) {
    cur.build = CNC.build(cur.job, tools(), params());
    pin(null);
    $('oLow').hidden = true;
    const S = cur.job.fin || cur.job.stock;
    $('file').replaceChildren(
      el('b', { text: cur.name }),
      ' · ' +
        [S.x1 - S.x0, S.y1 - S.y0, S.t].map(fmt).join(' × ') +
        ' mm · ' +
        cur.conn.nom +
        (cur.conn.etat === 'Expérimental' ? ' (expérimental)' : '')
    );
    const raw =
      cur.job.fin &&
      (cur.job.fin.x1 !== cur.job.stock.x1 ||
        cur.job.fin.y1 !== cur.job.stock.y1 ||
        cur.job.stock.x0 ||
        cur.job.stock.y0);
    $('oRaw').hidden = !raw;
    $('oWed').hidden = !cur.build.moves.some(m => m.wedge);
    $('oHid').hidden = !cur.build.moves.some(m => m.k === 'cyl' || m.k === 'slit');
    if (V) {
      V.load(cur.job, cur.build, keep);
      $('oLow').hidden = !V.hasLow;
    }
    $('tl').value = 1000;
    if (V && keep) V.seek(cur.build.total);
    diff();
    ops();
    checks();
    toolTab();
    code();
    strip();
    shown = -2;
    card(sel);
    status();
  }

  /* Détails d'un contrôle : quoi faire (toujours visible), puis pourquoi et chiffres de l'étape au clic. */
  function more(msg, op, shape) {
    const a = CNC.advice(msg),
      T = tools(),
      facts = [];
    if (op) {
      const K = op.cutting || {},
        g = op.geo[0] || {};
      if (op.tool) facts.push('outil n° ' + op.tool);
      if (g.d || g.dia)
        facts.push(
          'Ø' + fmt(g.d || g.dia) + (g.dia > 0 ? ' (fichier)' : T[op.tool] > 0 ? ' (vos outils)' : ' (supposé)')
        );
      if (op.limit < 1e3) facts.push('fraise Ø' + fmt(op.limit) + ' au maximum');
      if (op.depth > 0) facts.push('profondeur ' + fmt(op.depth) + ' sur ' + fmt(cur.job.stock.t) + ' mm');
      if (K.feed) facts.push('avance ' + fmt(K.feed) + ' m/min' + (K.feedSrc === 'estimé' ? ' (estimée)' : ''));
      facts.push('ligne ' + op.line);
    }
    if (shape && shape.k === 'cyl') {
      const t = Object.keys(T).filter(k => Math.abs(T[k] - 2 * shape.r) < 0.05);
      facts.push(
        t.length
          ? 'outil Ø' + fmt(2 * shape.r) + ' dans votre table : n° ' + t.join(', ')
          : 'aucun outil Ø' + fmt(2 * shape.r) + ' dans votre table'
      );
    }
    return [
      a ? el('small', { class: 'fix', text: 'À faire : ' + a.fix }) : null,
      a ? el('small', { class: 'why', text: 'Pourquoi : ' + a.why }) : null,
      facts.length ? el('small', { class: 'why', text: 'Détails : ' + facts.join(' · ') }) : null,
      a || facts.length ? el('small', { class: 'mi', text: "Plus d'infos" }) : null
    ];
  }
  const unfold = b => document.querySelectorAll('#chk .row').forEach(r => r.setAttribute('aria-expanded', r === b));
  /* Clic sur un contrôle : lecture 2 s avant l'endroit concerné, vue rapprochée dessus. */
  function playAt(i, p) {
    const o = cur.job.ops[i];
    if (!p || !V || !(o.t0 >= 0)) return playFrom(i);
    const t = CNC.timeAt(cur.build, o, p);
    select(i, false);
    V.rest = false;
    V.seek(t + 1e-4);
    if (o.kind === 'chant') chant(o);
    pin(p);
    aim = i;
    V.seek(Math.max(0, t - 2 * $('spd').value));
    run();
  }

  /* ---------- Comparaison avec le dessin (STEP) ---------- */
  function openStep(name, text) {
    if (!cur) return;
    const b = $('cmp');
    stop();
    b.disabled = true;
    b.textContent = 'Comparaison…';
    setTimeout(() => {
      try {
        step = { name, solids: CNC.readStep(text), error: '' };
      } catch (e) {
        step = { name, solids: null, error: e.message };
      }
      b.disabled = false;
      b.textContent = 'Comparer au dessin (STEP)';
      if (V) {
        V.showDiff = true;
        $('oDif').setAttribute('aria-pressed', 'true');
      }
      diff();
      checks();
      tab($('t-chk'));
    }, 30);
  }
  function diff() {
    if (step && step.solids) {
      try {
        step.res = CNC.compareStep(cur.job, cur.build, step.solids, tools());
        step.error = '';
      } catch (e) {
        step.res = null;
        step.error = e.message;
      }
    }
    const L = step && step.res ? step.res.list : [],
      show = L.some(d => d.shape);
    $('oDif').hidden = !show;
    if (V) V.setDiff(L);
  }
  function diffRows() {
    if (!step) return [];
    const R = step.res,
      H = el('h2', { text: 'Comparaison avec ' + step.name });
    if (!R) return [H, el('p', { class: 'bad', text: 'Comparaison impossible : ' + step.error })];
    const lab = { erreur: 'Écart', attention: 'À vérifier', info: 'Info' };
    const bad = R.list.filter(d => d.lvl === 'erreur').length;
    const warn = R.list.filter(d => d.lvl === 'attention').length;
    return [
      H,
      el('p', {
        text:
          bad || warn
            ? [bad ? bad + (bad > 1 ? ' écarts' : ' écart') : '', warn ? warn + ' à vérifier' : '']
                .filter(Boolean)
                .join(', ') + '. En rouge dans la vue 3D.'
            : 'Aucun écart trouvé sur les perçages, découpes, poches et rainures comparés.'
      }),
      ...R.list.map(d => {
        const b = el('button', {
          class: 'row chk',
          'aria-expanded': 'false',
          onclick: () => {
            unfold(b);
            if (d.op >= 0) return playAt(d.op, d.p);
            if (V) {
              stop();
              V.rest = true;
              V.seek(cur.build.total);
              $('tl').value = 1000;
              status();
            }
            if (d.p) {
              pin(d.p);
              if (V && d.shape && d.shape.k === 'zone') V.look(V.world(d.p), 900);
            }
          }
        });
        b.append(
          el('i'),
          el(
            'span',
            {},
            el('b', { class: d.lvl, text: lab[d.lvl] }),
            el('small', { text: d.text }),
            ...more(d.text, d.op >= 0 ? cur.job.ops[d.op] : null, d.shape)
          )
        );
        b.firstChild.style.setProperty(
          '--k',
          d.lvl === 'erreur' ? 'var(--err)' : d.lvl === 'attention' ? 'var(--warn)' : 'var(--mut)'
        );
        return b;
      }),
      el('p', {
        text:
          'Non comparés : formes libres' +
          (R.skip ? ' (' + R.skip + ' dans ce dessin)' : '') +
          ' et rainures de chant. Les angles laissés ronds par la fraise sont ignorés.' +
          (cur.build.unknown.length ? " Un diamètre d'outil manque encore, ce qui peut fausser les bords." : '')
      }),
      el('h2', { text: 'Contrôles du programme' })
    ];
  }

  /* ---------- Onglets ---------- */
  function row(op, i) {
    const b = el('button', {
      class: 'row' + (op.off ? ' off' : '') + (i === sel ? ' sel' : ''),
      'data-op': i,
      onclick: () => playFrom(i),
      title: 'Lire à partir de 2 secondes avant cette étape'
    });
    const sw = el('i');
    sw.style.setProperty('--k', kindCss(op.kind));
    const n = op.geo.length;
    const d = [
      n > 1 ? n + ' trous' : '',
      op.depth > 0 ? 'prof. ' + fmt(op.depth) : '',
      op.tool ? 'outil ' + op.tool : op.geo[0] && op.geo[0].dia ? 'Ø' + fmt(op.geo[0].dia) : '',
      op.flip ? 'pièce retournée' : '',
      op.stop ? op.info : '',
      op.sub
    ]
      .filter(Boolean)
      .join(' · ');
    const w = cur.build.checks.find(c => c.op === i && c.lvl !== 'info');
    b.append(
      sw,
      el(
        'span',
        {},
        el(
          'span',
          { class: 'rt' },
          el('b', { text: i + 1 + '. ' + op.name }),
          w && !op.unsupported
            ? el('em', { class: w.lvl, text: w.lvl === 'erreur' ? 'erreur' : op.assumed ? 'supposé' : 'à vérifier' })
            : null,
          op.time > 0 ? el('span', { text: op.stop ? 'manuel' : dur(op.time) }) : null
        ),
        el('small', { text: d }),
        op.unsupported
          ? el('small', { class: 'bad', text: op.missing ? 'Non simulé : il manque ' + op.missing : 'Non simulé' })
          : op.off
            ? el('small', { text: 'Désactivé dans le programme' })
            : null
      )
    );
    return b;
  }
  /* Fiche de l'étape en cours : coupe du panneau à l'échelle et valeurs en clair. */
  const NS = 'http://www.w3.org/2000/svg';
  const sv = (t, a, x) => {
    const e = document.createElementNS(NS, t);
    for (const k in a) e.setAttribute(k, a[k]);
    if (x !== undefined) e.textContent = x;
    return e;
  };
  function section(op) {
    const T = cur.job.stock.t;
    const W = 132;
    const h = Math.min(56, Math.max(22, T * 2.2));
    const k = h / T;
    const y0 = 30;
    const g = op.geo[0];
    const d = g.d || g.dia || 6;
    const tilt = g.k === 'bevel';
    const s = sv('svg', {
      viewBox: '0 0 ' + W + ' 104',
      width: W,
      height: 104,
      role: 'img',
      'aria-label': 'Coupe du panneau'
    });
    const col = kindCss(op.kind);
    const dep = op.depth;
    s.append(sv('rect', { x: 6, y: y0, width: W - 12, height: h, fill: 'rgb(219,186,140)', stroke: 'rgb(120,90,55)' }));
    if (op.kind === 'chant')
      s.append(
        sv('rect', {
          x: 6,
          y: y0 + h - (g.p[2] + (g.w || d) / 2) * k,
          width: Math.min(W - 24, dep * k),
          height: (g.w || d) * k,
          fill: col
        })
      );
    else {
      const under = !op.flip && ((g.k === 'hole' && g.dir[2] > 0) || g.face === 'bottom');
      const w = Math.max(5, Math.min(46, (g.k === 'area' && g.pocket ? 46 / k : d) * k));
      const out = g.k === 'path' && g.comp && op.calib;
      const x = out ? W - 6 - Math.max(4, op.calib[1] * k) : 6 + (W - 12) / 2 - w / 2;
      const hh = Math.min(h + 12, dep * k);
      s.append(
        sv('rect', {
          x,
          y: under ? y0 + h - hh : y0,
          width: out ? Math.min(w, 16) : w,
          height: hh,
          fill: col,
          'fill-opacity': 0.85
        })
      );
    }
    if (tilt) {
      s.lastChild.remove();
      const a = (g.tilt * Math.PI) / 180;
      const x0 = W / 2 - 16;
      const z = dep * k;
      const x1 = x0 + Math.tan(a) * z;
      const w = Math.max(3, g.nb * k);
      s.append(
        sv('polygon', {
          points: [
            [x0, y0],
            [x1, y0 + z],
            [x1 + w * Math.cos(a), y0 + z - w * Math.sin(a)],
            [x0 + w / Math.cos(a), y0]
          ]
            .map(q => q.join(','))
            .join(' '),
          fill: col
        })
      );
    }
    const tx = (y, t) =>
      s.append(sv('text', { x: W / 2, y, 'text-anchor': 'middle', 'font-size': 12, fill: 'currentColor' }, t));
    const rest = T - dep;
    tx(20, (op.kind === 'chant' ? 'chant, prof. ' : 'prof. ') + fmt(dep) + ' mm');
    tx(
      y0 + h + 20 > 100 ? 100 : y0 + h + 20,
      op.kind === 'chant'
        ? 'à Z ' + fmt(g.p[2]) + ' sur ' + fmt(T)
        : rest > 0.01
          ? 'reste ' + fmt(rest) + ' sur ' + fmt(T)
          : rest < -0.01
            ? 'dépasse de ' + fmt(-rest) + ' dessous'
            : 'traverse'
    );
    return s;
  }
  let shown = -2;
  function card(i, force) {
    if (i === shown && !force) return;
    shown = i;
    const C = $('card'),
      op = cur && cur.job.ops[i];
    C.hidden = !op;
    if (!op) return;
    const K = op.cutting,
      g = op.geo[0],
      out = [el('h2', { text: i + 1 + '. ' + op.name })];
    if (g && K && op.depth > 0) {
      const src = { fichier: 'fichier', table: 'vos outils', estimé: 'estimé' };
      const own = g.dia > 0;
      const tb = tools()[op.tool] > 0;
      const slot = op.kind === 'rainure';
      const q = g.poly;
      const p =
        g.p ||
        (g.k === 'bevel'
          ? g.a
          : g.pts
            ? g.pts[0]
            : slot
              ? [(q[0][0] + q[3][0]) / 2, (q[0][1] + q[3][1]) / 2]
              : [q.reduce((a, v) => a + v[0], 0) / q.length, q.reduce((a, v) => a + v[1], 0) / q.length]);
      const L = [];
      const add = (a, b, c, bad) =>
        L.push(
          el(
            'div',
            {},
            el('dt', { text: a }),
            el('dd', {}, el('b', { text: b }), c ? el('small', { class: bad ? 'bad' : '', text: c }) : null)
          )
        );
      if (op.tool) add('Outil', 'n° ' + op.tool);
      add(
        slot ? 'Largeur' : 'Diamètre',
        fmt(g.d || g.dia || 0) + ' mm',
        g.k === 'slit'
          ? 'cote Lamello'
          : own
            ? 'fichier'
            : tb
              ? 'vos outils'
              : op.limit < 1e3
                ? 'supposé, max. ' + fmt(op.limit)
                : 'provisoire, à saisir',
        !own && !tb
      );
      if (g.k === 'bevel') add('Inclinaison', fmt(g.tilt) + '°', 'depuis la verticale');
      add('Avance', fmt(K.feed) + ' m/min', src[K.feedSrc]);
      add(
        'Rotation',
        K.rpm ? K.rpm + ' tr/min' : op.spin || 'inconnue',
        K.rpm ? src[K.rpmSrc] : op.spin ? 'fichier' : "base d'outils"
      );
      add('Durée', dur(op.time));
      if (op.flip) add('Face', "l'autre face");
      if (op.calib)
        add(
          'Enlève',
          [...new Set(op.calib)].length === 1
            ? fmt(op.calib[0]) + ' mm par côté'
            : op.calib.map(fmt).join(' / ') + ' mm',
          [...new Set(op.calib)].length === 1 ? '' : 'gauche, droite, devant, derrière'
        );
      else
        add(
          op.holes > 1 ? op.holes + ' trous dès' : slot ? "Départ, à l'axe" : g.k === 'area' ? 'Centre' : 'Départ',
          'X ' + fmt(p[0]) + '  Y ' + fmt(p[1])
        );
      out.push(el('div', { class: 'cg' }, section(op), el('dl', {}, ...L)));
    }
    cur.build.checks
      .filter(c => c.op === i)
      .slice(0, 4)
      .forEach(c =>
        out.push(
          el(c.p ? 'button' : 'p', {
            class: 'pb ' + c.lvl,
            text: c.msg,
            ...(c.p ? { onclick: () => playAt(i, c.p) } : {})
          })
        )
      );
    C.replaceChildren(...out);
  }
  /* Frise : une couleur par étape, largeur = durée. */
  function strip() {
    const T = cur.build.total,
      S = $('strip'),
      O = cur.job.ops;
    if (!(T > 0) || O.length > 600) return S.replaceChildren();
    S.replaceChildren(
      ...O.map((o, i) => {
        if (!(o.time > 0)) return null;
        const m = cur.build.moves[o.first];
        const e = el('i', {
          title: i + 1 + '. ' + o.name + ' · ' + dur(o.time),
          'data-op': i,
          class: cur.build.checks.some(c => c.op === i && c.lvl === 'erreur') ? 'erreur' : ''
        });
        e.style.cssText =
          'left:' + (100 * m.t0) / T + '%;width:' + (100 * o.time) / T + '%;background:' + kindCss(o.kind);
        return e;
      }).filter(Boolean)
    );
  }
  function ops() {
    const J = cur.job,
      max = 1500;
    $('ops').replaceChildren(
      ...(J.ops.length
        ? [
            el('p', {
              text:
                'Durée estimée : ' +
                dur(cur.build.cycle) +
                ", sans les changements d'outil ni les gestes manuels. La lecture à 1× est en temps réel."
            })
          ]
        : []),
      ...(J.title ? [el('p', { text: J.title })] : []),
      ...J.ops.slice(0, max).map(row),
      ...(J.ops.length > max
        ? [
            el('p', {
              text: 'Liste limitée aux ' + max + ' premiers usinages. Les ' + J.ops.length + ' sont simulés en 3D.'
            })
          ]
        : []),
      ...(J.ops.length ? [] : [el('p', { text: 'Aucun usinage dans ce fichier.' })])
    );
  }
  function checks() {
    const seen = new Map(),
      C = [];
    cur.build.checks.forEach(c => {
      const q = c.lvl !== 'erreur' && c.op >= 0 && seen.get(c.msg);
      if (q) q.also.push(c.op + 1);
      else {
        const d = { ...c, also: [] };
        seen.set(c.msg, d);
        C.push(d);
      }
    });
    const bad = C.filter(c => c.lvl !== 'info').length;
    const lab = { erreur: 'Erreur', attention: 'Attention', info: 'Info' };
    $('t-chk').querySelector('.n').textContent =
      bad + (step && step.res ? step.res.list.filter(d => d.lvl !== 'info').length : 0) || '';
    $('chk').replaceChildren(
      ...diffRows(),
      ...(C.length
        ? C.map(c => {
            const o = cur.job.ops[c.op];
            const b = el('button', {
              class: 'row chk',
              'aria-expanded': 'false',
              title: o ? 'Lire à partir de 2 secondes avant cet endroit' : '',
              onclick: () => {
                unfold(b);
                if (o) playAt(c.op, c.p);
              }
            });
            b.append(
              el('i'),
              el(
                'span',
                {},
                el('b', { class: c.lvl, text: lab[c.lvl] + (o ? ' · ' + (c.op + 1) + '. ' + o.name : '') }),
                el('small', {
                  text:
                    c.msg +
                    (c.also.length
                      ? ' · aussi étapes ' + c.also.slice(0, 12).join(', ') + (c.also.length > 12 ? '…' : '')
                      : '')
                }),
                ...more(c.msg, o)
              )
            );
            b.firstChild.style.setProperty(
              '--k',
              c.lvl === 'erreur' ? 'var(--err)' : c.lvl === 'attention' ? 'var(--warn)' : 'var(--mut)'
            );
            return b;
          })
        : [
            el('p', {
              text: "Rien à signaler sur la géométrie de ce fichier. Cela ne garantit pas qu'il est sûr sur la machine."
            })
          ]),
      el('h2', { text: 'Ce qui est contrôlé' }),
      el('p', {
        text: 'Trous et rainures qui se croisent, trous en double, perçages hors du panneau ou qui traversent, matière restante, ordre du calibrage, passage sous le panneau, diamètre et longueur des outils saisis.'
      }),
      el('h2', { text: "Ce qui n'est PAS contrôlé" }),
      el('p', {
        text: "Ventouses, butées, volume de la tête et des autres outils, limites des axes : ces données sont dans la machine, pas dans le fichier. Le bouton « Zones sans ventouse » montre où l'outil passe sous le panneau."
      })
    );
  }
  function toolTab() {
    const T = tools();
    const P = params();
    const used = new Set(
      cur.job.ops
        .filter(o => o.tool && o.geo.some(g => !(g.dia > 0) && (g.k !== 'area' || o.kind === 'poche')))
        .map(o => String(o.tool))
    );
    const here = new Map();
    cur.job.ops.forEach(o => {
      const k = CNC.toolKey(o);
      if (k && o.geo.length && !here.has(k)) here.set(k, o);
    });
    const all = [...new Set([...here.keys(), ...Object.keys(T), ...Object.keys(P)])].sort((a, b) =>
      a.localeCompare(b, 'fr', { numeric: true })
    );
    const miss = [...used].filter(t => !(T[t] > 0)).length;
    $('t-tool').querySelector('.n').textContent = miss || '';
    const out = [];
    if (cur.conn.id === 'gcode') {
      const S = cur.job.stock;
      const f = (k, l, v) =>
        el(
          'div',
          { class: 'f' + (cur.job.needStock ? ' miss' : '') },
          el('label', { for: 'st-' + k, text: l }),
          el('input', { id: 'st-' + k, type: 'number', step: 'any', min: '0', value: Math.round(v * 100) / 100 })
        );
      const z = el(
        'select',
        { id: 'st-z' },
        el('option', { value: 'dessus', text: 'Dessus' }),
        el('option', { value: 'dessous', text: 'Dessous' })
      );
      z.value = cur.job.zero;
      out.push(
        el('h2', { text: 'Panneau' }),
        f('l', 'Longueur X (mm)', S.x1 - S.x0),
        f('b', 'Largeur Y (mm)', S.y1 - S.y0),
        f('t', 'Épaisseur Z (mm)', S.t),
        el('div', { class: 'f' }, el('label', { for: 'st-z', text: 'Zéro Z de la pièce' }), z),
        el(
          'div',
          { class: 'act' },
          el('button', {
            text: 'Appliquer',
            onclick: () =>
              load(cur.name, cur.text, {
                keep: true,
                opt: {
                  stock: { l: num($('st-l').value), b: num($('st-b').value), t: num($('st-t').value) },
                  zero: $('st-z').value
                }
              })
          })
        )
      );
    }
    if (cur.conn.id === 'woodwop' && !demoTools) {
      const miss = [...new Set(cur.job.ops.map(o => o.missing).filter(Boolean))];
      const inp = el('input', {
        id: 'compf',
        type: 'file',
        multiple: '',
        accept: '.mpr',
        hidden: '',
        onchange: e => addComps([...e.target.files])
      });
      const has = Object.keys(comps);
      if (miss.length || has.length)
        out.push(
          el('h2', { text: 'Composants woodWOP' }),
          miss.length
            ? el('p', {
                text:
                  'Il manque : ' +
                  miss.join(', ') +
                  '. Ces fichiers sont en général dans le dossier ML4 du PC de la CNC.'
              })
            : null,
          has.length ? el('p', { text: 'Mémorisés : ' + has.join(', ') }) : null,
          el(
            'div',
            { class: 'act' },
            el('button', { text: 'Ajouter des composants (.mpr)', onclick: () => inp.click() }),
            has.length
              ? el('button', {
                  text: 'Tout oublier',
                  onclick: () => {
                    comps = {};
                    saveComps();
                    load(cur.name, cur.text, { keep: true });
                  }
                })
              : null,
            inp
          )
        );
    }
    out.push(el('h2', { text: 'Outils et vitesses' }));
    if (demoTools)
      out.push(
        el('p', {
          text: "Outils fictifs de l'exemple. Avec un vrai fichier, la table de la machine choisie est utilisée."
        })
      );
    else {
      const s = el(
        'select',
        {
          id: 'prof',
          onchange: e => {
            mem.prof = e.target.value;
            save();
            rebuild(true);
          }
        },
        ...Object.keys(mem.profiles).map(p => el('option', { text: p }))
      );
      s.value = mem.prof;
      out.push(
        el('p', {
          text: "Le programme ne contient souvent que le numéro d'outil. Recopier ici les valeurs de la base d'outils de la CNC : elles sont mémorisées sur cet ordinateur. Sans avance, une valeur estimée est utilisée. La longueur utile sert à détecter une collision du porte-outil."
        }),
        el(
          'div',
          { class: 'f', style: 'grid-template-columns:minmax(0,1fr) 180px' },
          el('label', { for: 'prof', text: 'Machine' }),
          s
        ),
        el(
          'div',
          { class: 'f', style: 'grid-template-columns:minmax(0,1fr) auto' },
          el('input', {
            id: 'pname',
            type: 'text',
            placeholder: "Nom d'une autre machine",
            'aria-label': "Nom d'une autre machine"
          }),
          el('button', {
            text: 'Ajouter',
            onclick: () => {
              const n = $('pname').value.trim();
              if (!n || Object.hasOwn(mem.profiles, n) || n === '__proto__') return;
              mem.profiles[n] = {};
              mem.params[n] = {};
              mem.prof = n;
              save();
              rebuild(true);
            }
          })
        )
      );
    }
    all.forEach((t, n) => {
      const o = here.get(t);
      const own = /Ø/.test(t);
      const K = o && o.cutting;
      const miss = used.has(t) && !(T[t] > 0);
      const q = P[t] || {};
      const g = o && o.geo[0];
      const box = (k, l, v, ph, set) => {
        const i = el('input', {
          id: k + '-' + n,
          type: 'number',
          step: 'any',
          min: '0',
          value: v > 0 ? v : '',
          placeholder: ph || '',
          onchange: e => {
            set(num(e.target.value));
            if (!demoTools) save();
            rebuild(true);
          }
        });
        return el('div', { class: k === 'd' && miss ? 'miss' : '' }, el('label', { for: k + '-' + n, text: l }), i);
      };
      const put = k => v => {
        const r = P[t] || (P[t] = {});
        if (v > 0) r[k] = v;
        else delete r[k];
        if (!Object.keys(r).length) delete P[t];
      };
      out.push(
        el(
          'div',
          { class: 'tl' },
          el('b', { text: own ? t : 'Outil ' + t }),
          el('small', {
            text: !o
              ? 'Non utilisé ici'
              : miss
                ? 'Diamètre à saisir'
                : o.name +
                  (g && g.dia > 0
                    ? ' · ' + (o.kind === 'rainure' ? 'largeur ' : 'Ø') + fmt(g.dia) + ' selon le fichier'
                    : '')
          }),
          el(
            'div',
            { class: 'tg' },
            own
              ? null
              : box('d', 'Ø mm', T[t], '', v => {
                  if (v > 0) T[t] = v;
                  else delete T[t];
                }),
            box(
              'f',
              'Avance m/min',
              q.f,
              K ? (K.feedSrc === 'fichier' ? fmt(K.feed) + ' (fichier)' : q.f ? '' : '≈ ' + fmt(K.feed)) : '',
              put('f')
            ),
            box('s', 'Tr/min', q.s, K && K.rpmSrc === 'fichier' && K.rpm ? K.rpm + ' (fichier)' : '', put('s')),
            box('l', 'Long. utile mm', q.l, '', put('l'))
          )
        )
      );
    });
    if (!all.length) out.push(el('p', { text: 'Ce fichier donne lui-même les diamètres : rien à saisir.' }));
    if (!demoTools) {
      const c = el('button', {
        text: 'Copier la table',
        onclick: async () => {
          try {
            await navigator.clipboard.writeText(
              JSON.stringify({ machine: mem.prof, diametres: T, reglages: P }, null, 1)
            );
            c.textContent = 'Table copiée';
          } catch (e) {
            c.textContent = 'Copie refusée';
          }
          setTimeout(() => (c.textContent = 'Copier la table'), 1600);
        }
      });
      out.push(el('div', { class: 'act' }, c));
    }
    $('tool').replaceChildren(...out.filter(Boolean));
  }
  let codeFrom = 1;
  const LIM = 1200;
  function code() {
    const L = cur.text.split(/\r\n|\r|\n/),
      at = sel >= 0 ? cur.job.ops[sel].line : 1;
    codeFrom = Math.max(1, Math.min(at - 200, L.length - LIM + 1));
    const o = cur.job.ops[sel];
    const hit = n => o && ((n >= o.line && n <= o.end) || (o.extra && n >= o.extra[0] && n <= o.extra[1]));
    if (cur.ex === undefined) cur.ex = cur.conn.explain && L.length < 60000 ? cur.conn.explain(L) : null;
    const ex = cur.ex;
    $('code').replaceChildren(
      ...L.slice(codeFrom - 1, codeFrom - 1 + LIM).map((s, i) => {
        const n = codeFrom + i,
          x = ex && ex[n - 1];
        return el(
          'div',
          { 'data-n': n, class: (hit(n) ? 'hl' : '') + (/^\s*[<\[\]]/.test(s) ? ' hd' : '') },
          el('span', { text: s }),
          x ? el('em', { text: x }) : null
        );
      }),
      ...(L.length > LIM
        ? [
            el('p', {
              text:
                'Lignes ' +
                codeFrom +
                ' à ' +
                Math.min(L.length, codeFrom + LIM - 1) +
                ' sur ' +
                L.length +
                '. Choisir un usinage pour afficher sa partie du code.',
              style: 'padding:0 12px'
            })
          ]
        : [])
    );
    if (o && !$('code').hidden) {
      const h = $('code').querySelector('[data-n="' + o.line + '"]');
      if (h) h.scrollIntoView({ block: 'center' });
    }
  }
  $('code').addEventListener('click', e => {
    const d = e.target.closest('[data-n]');
    if (!d) return;
    const n = +d.dataset.n;
    const i = cur.job.ops.findIndex(
      o => (n >= o.line && n <= o.end) || (o.extra && n >= o.extra[0] && n <= o.extra[1])
    );
    if (i >= 0) select(i, false);
  });
  function select(i, toggle) {
    sel = toggle && sel === i ? -1 : i;
    if (V) {
      V.sel = sel;
      V.draw();
    }
    document.querySelectorAll('#ops .row').forEach(r => r.classList.toggle('sel', +r.dataset.op === sel));
    const r = document.querySelector('#ops .row.sel');
    if (r && !$('ops').hidden) r.scrollIntoView({ block: 'nearest' });
    card(sel);
    code();
  }
  const TABS = [...document.querySelectorAll('#tabs button')];
  const tab = b => {
    TABS.forEach(t => {
      const on = t === b;
      t.setAttribute('aria-selected', on);
      t.tabIndex = on ? 0 : -1;
      $(t.getAttribute('aria-controls')).hidden = !on;
    });
    if (cur && b.id === 't-code') code();
    $('card').classList.toggle('off', b.id === 't-tool' || b.id === 't-chk');
  };
  TABS.forEach((b, i) => {
    b.addEventListener('click', () => tab(b));
    b.addEventListener('keydown', e => {
      const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (d) {
        const n = TABS[(i + d + TABS.length) % TABS.length];
        tab(n);
        n.focus();
      }
    });
  });

  /* ---------- Lecture ---------- */
  const stat = el('div', {
    id: 'stat',
    'aria-live': 'off',
    style: 'font-size:14px;color:var(--mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-height:1.45em'
  });
  $('tl').parentNode.prepend(
    stat,
    el('div', { id: 'hud' }),
    el('div', {
      id: 'strip',
      'aria-hidden': 'true',
      onclick: e => {
        const o = e.target.dataset.op;
        if (o !== undefined) playFrom(+o);
      }
    })
  );
  new ResizeObserver(() => {
    $('opts').style.bottom = $('play').offsetHeight + 10 + 'px';
  }).observe($('play'));
  const toolName = m => {
    if (m.k === 'flip') return '';
    const o = cur.job.ops[m.op],
      miss = o.tool && !(tools()[o.tool] > 0) && !(o.geo[0] && o.geo[0].dia > 0);
    return (
      ' · ' +
      (o.geo[0] && o.geo[0].k === 'slit'
        ? 'disque Ø'
        : o.kind === 'rainure'
          ? 'lame, largeur '
          : o.kind === 'percage' || o.kind === 'chant'
            ? 'mèche Ø'
            : 'fraise Ø') +
      fmt(m.r * 2) +
      (o.tool ? ' (outil ' + o.tool + (miss ? ', diamètre à saisir' : '') + ')' : '')
    );
  };
  function status() {
    const m = V && cur && cur.build.moves[V.index(V.time)];
    stat.textContent = m
      ? m.op + 1 + '. ' + cur.job.ops[m.op].name + (m.note ? ' · ' + m.note : '') + toolName(m)
      : cur
        ? 'Pièce terminée'
        : '';
    hud(m);
  }
  function hud(m) {
    const h = $('hud'),
      tp = V && V.tipPos(),
      p = tp && V.world(tp),
      o = m && cur.job.ops[m.op];
    if (!m || !p || m.k === 'flip') return h.replaceChildren();
    const K = o.cutting,
      L = [];
    L.push(
      [
        'Avance',
        m.k === 'move'
          ? 'rapide'
          : fmt(
              m.dur > 0.0011 ? (Math.hypot(m.b[0] - m.a[0], m.b[1] - m.a[1], m.b[2] - m.a[2]) / m.dur) * 0.06 : K.feed
            ) +
            ' m/min' +
            (K.feedSrc === 'estimé' ? ' ≈' : '')
      ],
      ['Rotation', K.rpm ? K.rpm + ' tr/min' : o.spin || 'à saisir'],
      ['X', p[0].toFixed(1)],
      ['Y', p[1].toFixed(1)],
      ['Z', p[2].toFixed(1)],
      ['Reste', dur(Math.max(0, cur.build.total - V.time))]
    );
    h.replaceChildren(
      ...L.map(([a, b]) => el('div', {}, el('span', { text: a }), el('b', { text: b.replace('.', ',') })))
    );
  }
  function run() {
    V.sel = -1;
    $('go').textContent = 'Pause';
    const on = playing;
    playing = performance.now();
    if (!on) requestAnimationFrame(tick);
  }
  const chant = o => {
    if (o.kind === 'chant' && o.geo[0]) V.showSide(o.geo[0].dir);
  };
  function playFrom(i) {
    // clic sur une étape : lecture 2 s avant son début
    select(i, false);
    const o = cur.job.ops[i];
    if (!V) return;
    if (!(o.t0 >= 0)) {
      stop();
      select(i, false);
      pin(o.at || null);
      return;
    }
    pin(null);
    aim = i;
    V.seek(Math.max(0, o.t0 - 2 * $('spd').value));
    chant(o);
    run();
  }
  function stop() {
    playing = 0;
    aim = -1;
    $('go').textContent = 'Lire';
    if (cur) status();
  }
  function tick(t) {
    if (!playing) return;
    const dt = Math.max(0, Math.min(0.1, (t - playing) / 1000));
    playing = Math.max(1, t);
    V.seek(V.time + dt * $('spd').value);
    $('tl').value = (1000 * V.time) / cur.build.total;
    follow();
    status();
    if (V.time >= cur.build.total) return stop();
    requestAnimationFrame(tick);
  }
  function follow() {
    const i = V.index(V.time),
      m = cur.build.moves[i];
    if (m && m.op >= aim) aim = -1;
    if (m && m.op !== sel && playing && aim < 0) {
      sel = m.op;
      card(sel);
      if (V.follow) chant(cur.job.ops[sel]);
      document.querySelectorAll('#ops .row').forEach(r => r.classList.toggle('sel', +r.dataset.op === sel));
      const r = document.querySelector('#ops .row.sel');
      if (r && !$('ops').hidden) r.scrollIntoView({ block: 'nearest' });
      if (!$('code').hidden) code();
    }
  }
  $('go').addEventListener('click', () => {
    if (!V || !cur || !cur.build.moves.length) return;
    if (playing) return stop();
    if (V.time >= cur.build.total) V.seek(0);
    run();
  });
  $('tl').addEventListener('input', e => {
    if (!V || !cur) return;
    stop();
    V.seek((cur.build.total * e.target.value) / 1000);
    status();
  });

  /* ---------- Commandes ---------- */
  [
    ['iso', '3D'],
    ['dessus', 'Dessus'],
    ['dessous', 'Dessous'],
    ['avant', 'Avant'],
    ['arriere', 'Arrière'],
    ['gauche', 'Gauche'],
    ['droite', 'Droite']
  ].forEach(([k, l]) => $('views').append(el('button', { text: l, onclick: () => V && cur && V.view(k) })));
  const tog = (id, f) =>
    $(id).addEventListener('click', e => {
      const on = e.currentTarget.getAttribute('aria-pressed') !== 'true';
      e.currentTarget.setAttribute('aria-pressed', on);
      if (V) {
        f(on);
        V.draw();
      }
    });
  tog('oPath', on => (V.paths = on));
  tog('oTint', on => (V.tint = on ? 1 : 0));
  tog('oRaw', on => {
    V.rawView = on;
  });
  tog('oLow', on => {
    V.low = on;
    if (on) {
      stop();
      V.rest = true;
      V.view('dessous');
    }
  });
  tog('oDif', on => {
    V.showDiff = on;
  });
  tog('oWed', on => {
    V.noWedge = !on;
  });
  tog('oHid', on => {
    V.hidden = on;
  });
  tog('oFol', on => {
    pin(null);
    V.setFollow(on);
  });
  if (V)
    V.onPick = i => {
      select(i, false);
    };
  $('conn').append(
    ...[...CNC.connectors]
      .sort((a, b) => (b.id === CNC.defaultFormat) - (a.id === CNC.defaultFormat))
      .map(c => el('option', { value: c.id, text: c.nom + (c.etat === 'Expérimental' ? ' – expérimental' : '') })),
    el('option', { value: '', text: 'Format automatique' })
  );
  $('conn').value = CNC.defaultFormat;
  $('conn').addEventListener('change', () => {
    if (cur && !demoTools) load(cur.name, cur.text, { opt: cur.opt });
  });
  $('demo').append(
    ...Object.entries(CNC.samples).map(([k]) =>
      el('option', { value: k, text: 'Exemple ' + CNC.connectors.find(c => c.id === k).nom.split(' ')[0] })
    )
  );
  $('demo').addEventListener('change', e => {
    const k = e.target.value;
    if (k) demo(k);
  });
  function demo(k) {
    const s = CNC.samples[k];
    load(s.name, s.text, { demo: true, tools: s.tools, opt: { stock: s.stock, zero: s.zero } });
    $('demo').value = k;
  }
  const stepFile = async f => {
    if (!f) return;
    if (f.size > 80e6) return fail('Dessin trop volumineux (plus de 80 Mo).');
    openStep(f.name, decode(await f.arrayBuffer()));
  };
  $('cmp').addEventListener('click', () => $('pstep').click());
  $('pstep').addEventListener('change', e => {
    stepFile(e.target.files[0]);
    e.target.value = '';
  });
  const readFile = async f => {
    if (!f) return;
    if (/\.(stp|step)$/i.test(f.name)) return stepFile(f);
    if (f.size > 40e6) return fail('Fichier trop volumineux (plus de 40 Mo).');
    loadBytes(f.name, await f.arrayBuffer());
  };
  $('pick').addEventListener('change', e => {
    readFile(e.target.files[0]);
    e.target.value = '';
  });
  let dd = 0;
  addEventListener('dragenter', e => {
    e.preventDefault();
    dd++;
    $('drop').hidden = false;
  });
  addEventListener('dragover', e => e.preventDefault());
  addEventListener('dragleave', () => {
    if (--dd <= 0) {
      dd = 0;
      $('drop').hidden = true;
    }
  });
  addEventListener('drop', e => {
    e.preventDefault();
    dd = 0;
    $('drop').hidden = true;
    const f = e.dataTransfer.files[0];
    if (f && window.desktop)
      window.desktop.openDropped(f).then(ok => {
        if (!ok) readFile(f);
      });
    else readFile(f);
  });

  /* ---------- Application Windows ---------- */
  const D = window.desktop;
  if (D) {
    $('watch').hidden = false;
    $('open').addEventListener('click', () => D.open());
    D.onFile(f => {
      setTimeout(() => {
        if (f.step && cur && cur.name === f.name && !step) openStep(f.step.name, decode(f.step.data));
      }, 60);
      const near = {};
      for (const k in f.near || {}) near[k] = decode(f.near[k]);
      loadBytes(f.name, f.data, f.reload, near);
    });
    $('watch').addEventListener('click', async e => {
      const on = e.currentTarget.getAttribute('aria-pressed') !== 'true',
        b = e.currentTarget;
      b.setAttribute('aria-pressed', await D.watch(on));
    });
    D.onUpdate(u => {
      $('upd').hidden = false;
      $('updt').textContent = u.text;
      $('updb').hidden = !u.ready;
      if (u.hide)
        setTimeout(() => {
          $('upd').hidden = true;
        }, 4000);
    });
    $('updb').addEventListener('click', () => D.install());
    D.version().then(v => {
      document.querySelector('h1').title = 'Version ' + v;
    });
  } else $('open').addEventListener('click', () => $('pick').click());

  /* ---------- Démarrage (reprend le fichier ouvert si la page se recharge) ---------- */
  const hot = window.claude && window.claude.hot;
  const start = d => {
    if (d && d.text) load(d.name, d.text, { opt: d.opt });
    else demo('woodwop');
    if (D) D.ready();
  };
  if (hot && hot.snapshot)
    hot.snapshot(() =>
      cur && !demoTools && cur.text.length < 2e6 ? { name: cur.name, text: cur.text, opt: cur.opt } : {}
    );
  if (hot && hot.ready) hot.ready(start);
  else start((hot && hot.data) || {});
  window.VisuCNC = {
    get state() {
      return cur;
    },
    viewer: V,
    load,
    demo,
    openStep,
    get step() {
      return step;
    }
  };
})();
