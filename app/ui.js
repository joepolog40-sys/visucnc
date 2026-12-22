/* VisuCNC — interface : ouverture des fichiers, lecture de la simulation et commandes.
   Fonctionne dans un navigateur et dans l'application Windows (window.desktop). */
(function () {
  'use strict';
  const { $, el } = CNC.dom;
  const fr = CNC.fr;
  const D = window.desktop;

  /* ---------- Réglages mémorisés sur l'ordinateur ---------- */
  const store = {
    get(key, ok, other) {
      try {
        const v = JSON.parse(localStorage.getItem(key));
        return v && ok(v) ? v : other;
      } catch (_) {
        return other;
      }
    },
    set(key, v) {
      try {
        localStorage.setItem(key, JSON.stringify(v));
      } catch (_) {
        // stockage refusé par le navigateur : les réglages durent le temps de la session
      }
    }
  };
  const KEY = 'visucnc.v1';
  const PARTS = 'visucnc.composants';
  const mem = store.get(KEY, v => v.profiles && v.profiles[v.prof], { prof: 'Ma CNC', profiles: { 'Ma CNC': {} } });
  let parts = store.get(PARTS, v => typeof v === 'object', {});
  CNC.seedMachines(mem);
  store.set(KEY, mem);

  /* ---------- État ---------- */
  let V = null; // vue 3D
  let playing = 0; // instant de la dernière image, 0 à l'arrêt
  let aim = -1; // étape visée : ne pas changer de sélection avant de l'atteindre
  let measure = null;
  const app = {
    cur: null, // { name, text, conn, job, build, opt }
    step: null, // dessin comparé : { name, solids, res, error }
    sel: -1,
    demo: null, // outils et réglages fictifs d'un exemple
    tools: () => (app.demo ? app.demo.tools : mem.profiles[mem.prof]),
    params: () => (app.demo ? app.demo.params : mem.params[mem.prof] || (mem.params[mem.prof] = {})),
    color(kind) {
      const i = ['percage', 'chant', 'fraisage', 'rainure', 'poche'].indexOf(kind);
      const c = V && i >= 0 ? V.colors.kinds[i] : [0.5, 0.5, 0.5];
      return 'rgb(' + c.map(v => Math.round(v * 255)).join(',') + ')';
    },
    machine: () => mem.prof,
    machines: () => Object.keys(mem.profiles),
    useMachine(name, create) {
      if (create) {
        if (!name || name === '__proto__' || Object.hasOwn(mem.profiles, name)) return;
        mem.profiles[name] = {};
        mem.params[name] = {};
      }
      mem.prof = name;
      app.saveTools();
    },
    saveTools() {
      if (!app.demo) store.set(KEY, mem);
      rebuild(true);
    },
    components: () => Object.keys(parts),
    async addComponents(files) {
      if (!files) parts = {};
      else
        for (const f of files)
          if (/\.mpr$/i.test(f.name) && f.size < 2e6) parts[f.name.toLowerCase()] = decode(await f.arrayBuffer());
      store.set(PARTS, parts);
      app.reload();
    },
    reload: opt => load(app.cur.name, app.cur.text, { keep: true, opt }),
    select,
    playFrom,
    playAt,
    showGap
  };
  const panels = CNC.panels(app);

  /* ---------- Vue 3D ---------- */
  function fail(msg) {
    $('fail').hidden = !msg;
    $('fail').querySelector('p').textContent = msg || '';
  }
  function overlay(v) {
    const put = (e, q) => {
      e.style.left = q[0] + 'px';
      e.style.top = q[1] + 'px';
    };
    if ($('pin').at) put($('pin'), v.project($('pin').at, true));
    document.querySelectorAll('.ax').forEach(a => {
      const p = [0, 0, 0];
      p[a.dataset.i] = v.axLen * (a.dataset.i === '2' ? 0.8 : 1) * 1.12;
      put(a, v.project(p));
    });
    if (measure) measure.paint();
  }
  /* Repère rouge sur l'endroit d'un contrôle, vue rapprochée dessus. */
  function pin(p) {
    $('pin').at = p;
    $('pin').hidden = !p;
    if (!p || !V) return;
    if (V.follow) $('oFol').click();
    V.look(V.world(p), 260);
  }
  try {
    V = new CNC.Viewer($('cv'), overlay);
  } catch (e) {
    fail(
      "L'affichage 3D demande WebGL 2. Mettre à jour le pilote graphique ou activer l'accélération matérielle. (" +
        e.message +
        ')'
    );
  }
  const dark = matchMedia('(prefers-color-scheme:dark)');
  function theme() {
    if (!V) return;
    const set = document.documentElement.dataset.theme;
    const night = set ? set === 'dark' : dark.matches;
    V.colors.line = night ? [0.05, 0.06, 0.08] : [0.1, 0.1, 0.12];
    V.colors.acc = night ? [0.51, 0.71, 0.9] : [0.12, 0.37, 0.6];
    V.draw();
  }
  dark.addEventListener('change', theme);
  new MutationObserver(theme).observe(document.documentElement, { attributeFilter: ['data-theme'] });
  theme();

  /* ---------- Ouverture ---------- */
  function decode(buf) {
    const b = new Uint8Array(buf);
    if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
    try {
      return new TextDecoder('utf-8', { fatal: true }).decode(b);
    } catch (_) {
      return new TextDecoder('windows-1252').decode(b);
    }
  }
  function loadBytes(name, buf, keep, near) {
    const head = new Uint8Array(buf).subarray(0, 4000);
    const closed = /\.mprxe?$/i.test(name);
    if (closed || (head[0] !== 0xff && head.filter(x => x === 0).length > 20)) {
      stop();
      return fail(
        closed
          ? "Les fichiers MPRX et MPRXE sont dans un format fermé. Dans woodWOP, enregistrer le programme au format .mpr, puis l'ouvrir ici."
          : 'Ce fichier est binaire. VisuCNC lit les programmes CNC au format texte.'
      );
    }
    load(name, decode(buf), { keep, near });
  }
  /* o : keep = même fichier relu, demo = exemple { tools }, opt = panneau du G-code, near = composants voisins. */
  function load(name, text, o = {}) {
    stop();
    const id = $('conn').value;
    const conn = o.demo ? CNC.detect(text, name) : CNC.pickFormat(text, name, id);
    if (!conn)
      return fail(
        `Format non reconnu pour « ${name} ». Le choisir dans Options. S'il n'y figure pas, un connecteur doit être ajouté.`
      );
    const opt = o.opt || (o.keep && app.cur ? app.cur.opt : {});
    let job;
    try {
      job = conn.parse(text, { ...opt, components: { ...parts, ...o.near } });
    } catch (e) {
      return fail(`« ${name} » (${conn.nom}) : ${e.message}`);
    }
    fail('');
    if ((id || o.demo) && conn.id !== id) $('conn').value = conn.id; // la liste suit le vrai format du fichier
    if (!o.keep) {
      app.step = null;
      app.demo = o.demo ? { tools: { ...o.demo.tools }, params: {} } : null;
      if (!o.demo) $('demo').value = '';
    }
    app.cur = { name, text, conn, job, opt };
    for (const k in job.toolHints || {}) if (!(app.tools()[k] > 0)) app.tools()[k] = job.toolHints[k];
    app.sel = -1;
    if (V) V.sel = -1;
    rebuild(o.keep);
  }
  /* Recalcule tout après un nouveau fichier ou un outil modifié. */
  function rebuild(keep) {
    const cur = app.cur;
    if (!cur) return;
    const { job } = cur;
    cur.build = CNC.build(job, app.tools(), app.params());
    pin(null);
    const S = job.stock;
    const F = job.fin || S;
    $('file').replaceChildren(
      el('span', { class: 'name', text: cur.name }),
      el('span', { text: [F.x1 - F.x0, F.y1 - F.y0, F.t].map(fr).join(' × ') + ' mm' }),
      el('span', { text: cur.conn.nom + (cur.conn.etat === 'Expérimental' ? ' (expérimental)' : '') })
    );
    document.title = cur.name + ' - VisuCNC';
    const has = f => cur.build.moves.some(f);
    $('oRaw').hidden = !job.fin || !(F.x1 !== S.x1 || F.y1 !== S.y1 || S.x0 || S.y0);
    $('oWed').hidden = !has(m => m.wedge);
    $('oHid').hidden = !has(m => m.k === 'cyl' || m.k === 'slit');
    if (V) {
      V.load(job, cur.build, keep);
      if (keep) V.seek(cur.build.total);
    }
    $('oLow').hidden = !V || !V.hasLow;
    if (measure) measure.reset();
    compare();
    panels.ops();
    panels.checks();
    panels.tools();
    panels.code();
    panels.strip();
    panels.card(true);
    status();
  }

  /* ---------- Comparaison avec le dessin (STEP) ---------- */
  function openStep(name, text) {
    if (!app.cur) return;
    stop();
    $('cmp').disabled = true;
    $('cmp').textContent = 'Comparaison…';
    setTimeout(() => {
      app.step = { name, solids: null, res: null, error: '' };
      try {
        app.step.solids = CNC.readStep(text);
      } catch (e) {
        app.step.error = e.message;
      }
      $('cmp').disabled = false;
      $('cmp').textContent = 'Comparer au dessin';
      if (V) V.showDiff = true;
      $('oDif').setAttribute('aria-pressed', 'true');
      compare();
      panels.checks();
      tab($('t-chk'));
    }, 30);
  }
  function compare() {
    const step = app.step;
    if (step && step.solids) {
      step.res = null;
      try {
        step.res = CNC.compareStep(app.cur.job, app.cur.build, step.solids, app.tools());
        step.error = '';
      } catch (e) {
        step.error = e.message;
      }
    }
    const L = step && step.res ? step.res.list : [];
    $('oDif').hidden = !L.some(d => d.shape);
    if (V) V.setDiff(L);
  }
  function showGap(d) {
    if (d.op >= 0) return playAt(d.op, d.p);
    stop();
    if (V) {
      V.rest = true;
      V.seek(app.cur.build.total);
      status();
    }
    if (!d.p) return;
    pin(d.p);
    if (V && d.shape && d.shape.k === 'zone') V.look(V.world(d.p), 900);
  }

  /* ---------- Sélection et onglets ---------- */
  function select(i) {
    app.sel = i;
    if (V) {
      V.sel = i;
      V.draw();
    }
    panels.card();
    panels.mark();
    panels.code();
  }
  const TABS = [...document.querySelectorAll('#tabs button')];
  function tab(b) {
    TABS.forEach(t => {
      const on = t === b;
      t.setAttribute('aria-selected', on);
      t.tabIndex = on ? 0 : -1;
      $(t.getAttribute('aria-controls')).hidden = !on;
    });
    if (app.cur && b.id === 't-code') panels.code();
    if (b.id === 't-ops') panels.mark();
    $('card').classList.toggle('off', b.id === 't-tool' || b.id === 't-chk');
  }
  TABS.forEach((b, i) => {
    b.addEventListener('click', () => tab(b));
    b.addEventListener('keydown', e => {
      const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!d) return;
      const n = TABS[(i + d + TABS.length) % TABS.length];
      tab(n);
      n.focus();
    });
  });

  /* ---------- Lecture ---------- */
  const clock = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  const speed = () => +$('spd').value;
  function toolName(m, op) {
    if (m.k === 'flip') return '';
    const g = op.geo[0];
    const name =
      g && g.k === 'slit'
        ? 'disque Ø'
        : op.kind === 'rainure'
          ? 'lame, largeur '
          : op.kind === 'percage' || op.kind === 'chant'
            ? 'mèche Ø'
            : 'fraise Ø';
    return name + fr(m.r * 2) + (op.tool ? ' (outil ' + op.tool + ')' : '');
  }
  function status() {
    const { cur } = app;
    if (!cur || !V) return;
    const T = cur.build.total;
    const m = cur.build.moves[V.index(V.time)];
    const op = m && cur.job.ops[m.op];
    $('stat').textContent = m
      ? [m.op + 1 + '. ' + op.name, m.note, toolName(m, op)].filter(Boolean).join(', ').replaceAll(' · ', ', ')
      : 'Pièce terminée';
    $('tl').value = T ? (1000 * V.time) / T : 1000;
    $('clock').textContent = clock(V.time) + ' / ' + clock(T);
    $('hud').replaceChildren(
      ...readout(m, op).map(([a, b]) => el('div', {}, el('span', { text: a }), el('b', { text: b })))
    );
  }
  function readout(m, op) {
    const tip = V.tipPos();
    if (!m || !tip || m.k === 'flip') return [];
    const K = op.cutting;
    const way = Math.hypot(...m.b.map((v, i) => v - m.a[i]));
    const feed = m.dur > 0.0011 ? (way / m.dur) * 0.06 : K.feed;
    const one = v => v.toFixed(1).replace('.', ',');
    const p = V.world(tip).map(one);
    return [
      ['X', p[0]],
      ['Y', p[1]],
      ['Z', p[2]],
      ['Avance', m.k === 'move' ? 'rapide' : fr(feed) + ' m/min' + (K.feedSrc === 'estimé' ? ' (estimée)' : '')],
      ['Rotation', K.rpm ? K.rpm + ' tr/min' : op.spin || 'à saisir']
    ];
  }
  const icon = () =>
    $('go')
      .querySelector('path')
      .setAttribute('d', playing ? 'M3 2h4v12H3zM9 2h4v12H9z' : 'M4 2l10 6-10 6z');
  function run() {
    V.sel = -1;
    const on = playing;
    playing = performance.now();
    $('go').setAttribute('aria-label', 'Mettre en pause');
    icon();
    if (!on) requestAnimationFrame(tick);
  }
  function stop() {
    playing = 0;
    aim = -1;
    $('go').setAttribute('aria-label', 'Lire la simulation');
    icon();
    status();
  }
  function tick(t) {
    if (!playing) return;
    const dt = Math.max(0, Math.min(0.1, (t - playing) / 1000));
    playing = Math.max(1, t);
    V.seek(V.time + dt * speed());
    follow();
    if (V.time >= app.cur.build.total) return stop();
    status();
    requestAnimationFrame(tick);
  }
  /* L'étape en cours devient l'étape choisie dans le panneau. */
  function follow() {
    const m = app.cur.build.moves[V.index(V.time)];
    if (!m) return;
    if (m.op >= aim) aim = -1;
    if (m.op === app.sel || aim >= 0) return;
    app.sel = m.op;
    panels.card();
    panels.mark();
    if (V.follow) faceEdge(app.cur.job.ops[m.op]);
    if (!$('code').hidden) panels.code();
  }
  /* Tourne la vue vers le chant percé. */
  function faceEdge(op) {
    if (op.kind === 'chant' && op.geo[0]) V.showSide(op.geo[0].dir);
  }
  /* Clic sur une étape : lecture 2 s avant son début. */
  function playFrom(i) {
    select(i);
    if (!V) return;
    const op = app.cur.job.ops[i];
    if (!(op.t0 >= 0)) {
      stop();
      return pin(op.at || null);
    }
    pin(null);
    aim = i;
    V.seek(Math.max(0, op.t0 - 2 * speed()));
    faceEdge(op);
    run();
  }
  /* Clic sur un contrôle : lecture 2 s avant l'endroit concerné, vue rapprochée dessus. */
  function playAt(i, p) {
    const op = app.cur.job.ops[i];
    if (!p || !V || !(op.t0 >= 0)) return playFrom(i);
    const t = CNC.timeAt(app.cur.build, op, p);
    select(i);
    V.rest = false;
    V.seek(t + 1e-4); // à cet instant, pour viser le bon côté si la pièce est retournée
    faceEdge(op);
    pin(p);
    aim = i;
    V.seek(Math.max(0, t - 2 * speed()));
    run();
  }
  $('go').addEventListener('click', () => {
    if (!V || !app.cur || !app.cur.build.moves.length) return;
    if (playing) return stop();
    if (V.time >= app.cur.build.total) V.seek(0);
    run();
  });
  $('tl').addEventListener('input', e => {
    if (!V || !app.cur) return;
    const t = (app.cur.build.total * e.target.value) / 1000;
    stop();
    V.seek(t);
    status();
  });

  /* ---------- Mesure ---------- */
  function measured(m) {
    const r = m.result;
    $('mhint').textContent = m.hint;
    const out = [];
    if (r) {
      out.push(el('strong', { text: m.text(r) }));
      const line = (a, b) => out.push(el('span', { text: a }), el('b', { text: b }));
      if (r.kind === 'points') ['X', 'Y', 'Z'].forEach((a, i) => line(a, fr(r.delta[i]) + ' mm'));
      if (r.kind === 'planes') line('Plans parallèles', 'à 90°');
      if (r.kind === 'angle') line("Écart à l'équerre", fr(r.square) + '°');
      const T = app.tools();
      const guess = m.picks.some(q => {
        const o = q.op >= 0 && app.cur.job.ops[q.op];
        return o && (o.assumed || o.geo.some(g => !(g.dia > 0) && g.k !== 'area' && !(T[o.tool] > 0)));
      });
      if (guess) out.push(el('small', { text: "Dépend d'un usinage ou d'un diamètre d'outil supposé." }));
    }
    $('mres').replaceChildren(...out);
  }
  function measuring(on) {
    if (!measure || !app.cur) return;
    if (on) stop();
    $('meas').setAttribute('aria-pressed', on);
    $('mbox').hidden = !on;
    $('view').classList.toggle('measuring', on);
    measure.setOn(on);
  }
  function measureMode(mode) {
    $('mPts').setAttribute('aria-pressed', mode === 'points');
    $('mPla').setAttribute('aria-pressed', mode === 'planes');
    measure.setMode(mode);
  }
  if (V) {
    const coarse = matchMedia('(pointer: coarse)');
    measure = new CNC.Measure(V, $('ink'), measured);
    V.onTap = (x, y) => (measure.on ? measure.click(x, y, coarse.matches) : select(V.pick(x, y)));
    V.onHover = (x, y) => measure.move(x, y);
    $('cv').addEventListener('pointerleave', () => measure.on && measure.leave());
    $('meas').addEventListener('click', () => measuring(!measure.on));
    $('mPts').addEventListener('click', () => measureMode('points'));
    $('mPla').addEventListener('click', () => measureMode('planes'));
  }

  /* ---------- Menus et affichage ---------- */
  const MENUS = [
    [$('more'), $('moreM')],
    [$('show'), $('showM')]
  ];
  const menu = open =>
    MENUS.forEach(([b, m]) => {
      m.hidden = b !== open;
      b.setAttribute('aria-expanded', b === open);
    });
  MENUS.forEach(([b, m]) => b.addEventListener('click', () => menu(m.hidden ? b : null)));
  addEventListener('pointerdown', e => {
    if (!e.target.closest('.menu')) menu(null);
  });
  addEventListener('keydown', e => {
    if (e.key === 'Escape') {
      const open = MENUS.find(([, m]) => !m.hidden);
      if (open) {
        menu(null);
        open[0].focus();
      } else if (measure && measure.on && !measure.back()) measuring(false);
    } else if (
      /^m$/i.test(e.key) &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      !/^(INPUT|SELECT)$/.test(e.target.tagName)
    )
      measuring(!measure.on);
  });
  const VIEWS = {
    iso: '3D',
    dessus: 'Dessus',
    dessous: 'Dessous',
    avant: 'Avant',
    arriere: 'Arrière',
    gauche: 'Gauche',
    droite: 'Droite'
  };
  for (const k in VIEWS) $('views').append(el('button', { text: VIEWS[k], onclick: () => V && app.cur && V.view(k) }));
  const toggle = (id, set) =>
    $(id).addEventListener('click', e => {
      if (!V || !app.cur) return;
      const on = e.currentTarget.getAttribute('aria-pressed') !== 'true';
      e.currentTarget.setAttribute('aria-pressed', on);
      set(on);
      V.draw();
    });
  toggle('oPath', on => (V.paths = on));
  toggle('oTint', on => (V.tint = on ? 1 : 0));
  toggle('oRaw', on => (V.rawView = on));
  toggle('oDif', on => (V.showDiff = on));
  toggle('oWed', on => (V.noWedge = !on));
  toggle('oHid', on => (V.hidden = on));
  toggle('oFol', on => {
    pin(null);
    V.setFollow(on);
  });
  toggle('oLow', on => {
    V.low = on;
    if (!on) return;
    stop();
    V.rest = true;
    V.view('dessous');
  });

  /* ---------- Fichiers ---------- */
  const first = c => (c.id === CNC.defaultFormat ? 0 : 1);
  $('conn').append(
    ...[...CNC.connectors]
      .sort((a, b) => first(a) - first(b))
      .map(c => el('option', { value: c.id, text: c.nom + (c.etat === 'Expérimental' ? ' (expérimental)' : '') })),
    el('option', { value: '', text: 'Détection automatique' })
  );
  $('conn').value = CNC.defaultFormat;
  $('conn').addEventListener('change', () => {
    if (app.cur && !app.demo) load(app.cur.name, app.cur.text, { opt: app.cur.opt });
  });
  for (const k in CNC.samples)
    $('demo').append(el('option', { value: k, text: CNC.connectors.find(c => c.id === k).nom }));
  $('demo').addEventListener('change', e => {
    if (e.target.value) demo(e.target.value);
    menu(null);
  });
  function demo(k) {
    const s = CNC.samples[k];
    load(s.name, s.text, { demo: s, opt: { stock: s.stock, zero: s.zero } });
    $('demo').value = k;
  }
  async function readFile(f) {
    if (!f) return;
    const drawing = /\.(stp|step)$/i.test(f.name);
    const max = drawing ? 80 : 40;
    if (f.size > max * 1e6) return fail(`Fichier trop volumineux (plus de ${max} Mo).`);
    const buf = await f.arrayBuffer();
    if (drawing) openStep(f.name, decode(buf));
    else loadBytes(f.name, buf);
  }
  $('cmp').addEventListener('click', () => $('pstep').click());
  $('open').addEventListener('click', () => (D ? D.open() : $('pick').click()));
  for (const id of ['pick', 'pstep'])
    $(id).addEventListener('change', e => {
      readFile(e.target.files[0]);
      e.target.value = '';
    });
  let inside = 0; // éléments survolés pendant un glisser-déposer
  const drag = n => {
    inside = Math.max(0, n);
    $('drop').hidden = !inside;
  };
  addEventListener('dragenter', e => {
    e.preventDefault();
    drag(inside + 1);
  });
  addEventListener('dragover', e => e.preventDefault());
  addEventListener('dragleave', () => drag(inside - 1));
  addEventListener('drop', async e => {
    e.preventDefault();
    drag(0);
    const f = e.dataTransfer.files[0];
    if (f && !(D && (await D.openDropped(f)))) readFile(f);
  });

  /* ---------- Application Windows ---------- */
  if (D) {
    D.onFile(f => {
      const near = {};
      for (const k in f.near || {}) near[k] = decode(f.near[k]);
      loadBytes(f.name, f.data, f.reload, near);
      if (f.step && app.cur && app.cur.name === f.name && !app.step) openStep(f.step.name, decode(f.step.data));
    });
    $('watch').hidden = false;
    $('watch').addEventListener('click', async () => {
      const on = await D.watch($('watch').getAttribute('aria-pressed') !== 'true');
      $('watch').setAttribute('aria-pressed', on);
    });
    D.onUpdate(u => {
      $('upd').hidden = false;
      $('updt').textContent = u.text;
      $('updb').hidden = !u.ready;
      if (u.hide) setTimeout(() => ($('upd').hidden = true), 4000);
    });
    $('updb').addEventListener('click', () => D.install());
    D.version().then(v => {
      $('ver').hidden = false;
      $('ver').textContent = 'Version ' + v;
    });
  }

  /* ---------- Démarrage (reprend le fichier ouvert si la page se recharge) ---------- */
  icon();
  const hot = window.claude && window.claude.hot;
  const start = d => {
    if (d && d.text) load(d.name, d.text, { opt: d.opt });
    else demo('woodwop');
    if (D) D.ready();
  };
  if (hot && hot.snapshot)
    hot.snapshot(() => {
      const c = app.cur;
      return c && !app.demo && c.text.length < 2e6 ? { name: c.name, text: c.text, opt: c.opt } : {};
    });
  if (hot && hot.ready) hot.ready(start);
  else start((hot && hot.data) || {});
  window.VisuCNC = { app, viewer: V, measure, load, demo, openStep, select };
})();
