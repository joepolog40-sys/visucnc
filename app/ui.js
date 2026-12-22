/* VisuCNC — interface. Fonctionne dans un navigateur et dans l'application Windows (window.desktop). */
(function () {
  'use strict';
  const $ = i => document.getElementById(i), el = (t, a, ...c) => { const e = document.createElement(t); for (const k in a || {}) k === 'text' ? e.textContent = a[k] : k.startsWith('on') ? e.addEventListener(k.slice(2), a[k]) : e.setAttribute(k, a[k]); e.append(...c.filter(x => x !== null && x !== undefined)); return e; };
  const KEY = 'visucnc.v1', fmt = v => (Math.round(v * 100) / 100).toString().replace('.', ','), num = s => parseFloat(String(s).replace(',', '.'));
  let mem = { prof: 'Ma CNC', profiles: { 'Ma CNC': {} } }; try { const s = JSON.parse(localStorage.getItem(KEY)); if (s && s.profiles && s.profiles[s.prof]) mem = s; } catch (e) { }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(mem)); } catch (e) { } };
  let cur = null, V = null, sel = -1, playing = 0, aim = -1, demoTools = null;      // cur = { name, text, conn, job, build, opt }
  let comps = {}; try { comps = JSON.parse(localStorage.getItem('visucnc.composants')) || {}; } catch (e) { }
  const saveComps = () => { try { localStorage.setItem('visucnc.composants', JSON.stringify(comps)); } catch (e) { } };
  async function addComps(files) { for (const f of files) if (/\.mpr$/i.test(f.name) && f.size < 2e6) comps[f.name.toLowerCase()] = decode(await f.arrayBuffer()); saveComps(); load(cur.name, cur.text, { keep: true }); }
  if (!mem.params) mem.params = {}; let demoParams = {};
  const params = () => demoTools ? demoParams : mem.params[mem.prof] || (mem.params[mem.prof] = {}), dur = s => s < 60 ? fmt(Math.round(s * 10) / 10) + ' s' : Math.floor(s / 60) + ' min ' + String(Math.round(s % 60)).padStart(2, '0');
  const tools = () => demoTools || mem.profiles[mem.prof];
  const kindCss = k => { const i = ['percage', 'chant', 'fraisage', 'rainure', 'poche'].indexOf(k), c = V && i >= 0 ? V.colors.kinds[i] : [.5, .5, .5]; return 'rgb(' + c.map(v => Math.round(v * 255)).join(',') + ')'; };

  try { V = new CNC.Viewer($('cv'), labels); } catch (e) { fail('L\'affichage 3D demande WebGL 2. Mettre à jour le pilote graphique ou activer l\'accélération matérielle. (' + e.message + ')'); }
  function theme() {
    if (!V) return; const dark = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme:dark)').matches;
    V.colors.line = dark ? [.05, .06, .08] : [.1, .1, .12]; V.colors.acc = dark ? [.35, .58, 1] : [.04, .36, 1]; V.draw();
  }
  matchMedia('(prefers-color-scheme:dark)').addEventListener('change', theme); const mo = new MutationObserver(theme); mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] }); theme();
  function labels(v) { const pn = $('pin'); if (pn && pn.at) { const q = v.project(pn.at); pn.style.left = q[0] + 'px'; pn.style.top = q[1] + 'px'; } document.querySelectorAll('.ax').forEach(a => { const i = +a.dataset.i, p = [0, 0, 0]; p[i] = v.axLen * (i === 2 ? .8 : 1) * 1.12; const q = v.project(p); a.style.left = q[0] + 'px'; a.style.top = q[1] + 'px'; }); }
  function pin(p) { const e = $('pin'); e.at = p; e.hidden = !p; if (p && V) { if (V.follow) $('oFol').click(); V.look(p, 260); } }
  function fail(m) { $('fail').hidden = !m; $('fail').querySelector('p').textContent = m || ''; }

  /* ---------- Chargement ---------- */
  function decode(buf) { const b = new Uint8Array(buf); if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b); try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch (e) { return new TextDecoder('windows-1252').decode(b); } }
  function loadBytes(name, buf, keep, near) {
    const head = new Uint8Array(buf.slice ? buf.slice(0, 4000) : buf); let zero = 0; head.forEach(x => { if (x === 0) zero++; });
    if (/\.mprxe?$/i.test(name) || zero > 20 && head[0] !== 0xff) { stop(); fail(/\.mprxe?$/i.test(name) ? 'Les fichiers MPRX et MPRXE sont dans un format fermé. Dans woodWOP, enregistrer le programme au format .mpr, puis l\'ouvrir ici.' : 'Ce fichier est binaire. VisuCNC lit les programmes CNC au format texte.'); return; }
    load(name, decode(buf), { keep, near });
  }
  function load(name, text, o) {
    o = o || {}; stop(); if (!o.keep) { demoTools = o.tools ? { ...o.tools } : null; demoParams = {}; if (!o.demo) $('demo').value = ''; }
    const id = $('conn').value, auto = CNC.detect(text, name), sure = auto && auto.detect(text, name) === 1; let conn = id && !o.demo ? CNC.connectors.find(c => c.id === id) : auto;
    if (sure && conn !== auto) { conn = auto; $('conn').value = ''; }     // format choisi à la main mais contredit par le fichier
    if (!conn) { fail('Format non reconnu pour « ' + name + ' ». Choisir le format dans la liste en haut. S\'il n\'y figure pas, un connecteur doit être ajouté.'); return; }
    try {
      const opt = o.opt || (o.keep && cur ? cur.opt : {}), job = conn.parse(text, { ...opt, components: { ...comps, ...o.near } }); cur = { name, text, conn, job, opt }; fail('');
      if (job.toolHints) for (const k in job.toolHints) if (!(tools()[k] > 0)) tools()[k] = job.toolHints[k];
      sel = -1; if (V) V.sel = -1; rebuild(o.keep); if (o.demo) $('conn').value = '';
    } catch (e) { fail('« ' + name + ' » (' + conn.nom + ') : ' + e.message); }
  }
  function rebuild(keep) {
    cur.build = CNC.build(cur.job, tools(), params()); pin(null); $('oLow').hidden = true; const S = cur.job.fin || cur.job.stock;
    $('file').replaceChildren(el('b', { text: cur.name }), ' · ' + [S.x1 - S.x0, S.y1 - S.y0, S.t].map(fmt).join(' × ') + ' mm · ' + cur.conn.nom + (cur.conn.etat === 'Expérimental' ? ' (expérimental)' : ''));
    const raw = cur.job.fin && (cur.job.fin.x1 !== cur.job.stock.x1 || cur.job.fin.y1 !== cur.job.stock.y1 || cur.job.stock.x0 || cur.job.stock.y0); $('oRaw').hidden = !raw;
    if (V) { V.load(cur.job, cur.build, keep); $('oLow').hidden = !V.hasLow; } $('tl').value = 1000; if (V && keep) V.seek(cur.build.total); ops(); checks(); toolTab(); code(); status();
  }

  /* ---------- Onglets ---------- */
  function row(op, i) {
    const b = el('button', { class: 'row' + (op.off ? ' off' : '') + (i === sel ? ' sel' : ''), 'data-op': i, onclick: () => playFrom(i), title: 'Lire à partir de 2 secondes avant cette étape' }), sw = el('i'); sw.style.setProperty('--k', kindCss(op.kind)); const n = op.geo.length;
    const d = [op.sub, op.info, n > 1 ? n + ' trous' : '', op.tool ? 'outil ' + op.tool : op.geo[0] && op.geo[0].dia ? 'Ø' + fmt(op.geo[0].dia) : '', 'ligne ' + op.line].filter(Boolean).join(' · '), K = op.cutting, spd = K && op.time > 0 ? 'avance ' + fmt(K.feed) + ' m/min' + (K.feedSrc === 'estimé' ? ' (estimée)' : '') + (K.rpm ? ' · ' + K.rpm + ' tr/min' : op.spin ? ' · rotation ' + op.spin : '') + ' · ' + dur(op.time) : '', cal = op.calib && 'Calibrage : enlève ' + fmt(op.calib[0]) + ' mm à gauche, ' + fmt(op.calib[1]) + ' à droite, ' + fmt(op.calib[2]) + ' devant, ' + fmt(op.calib[3]) + ' derrière';
    b.append(sw, el('span', {}, el('b', { text: (i + 1) + '. ' + op.name }), el('small', { text: d }), cal ? el('small', { text: cal }) : null, spd ? el('small', { text: spd }) : null, op.assumed ? el('small', { class: 'bad', text: 'Passage supposé : il manque ' + op.missing }) : op.unsupported ? el('small', { class: 'bad', text: op.missing ? 'Non simulé : il manque ' + op.missing : 'Non simulé' }) : op.off ? el('small', { text: 'Désactivé dans le programme' }) : null)); return b;
  }
  function ops() { const J = cur.job, max = 1500; $('ops').replaceChildren(...(J.ops.length ? [el('p', { text: 'Durée estimée : ' + dur(cur.build.total) + ', sans les changements d\'outil. La lecture à 1× est en temps réel.' })] : []), ...(J.title ? [el('p', { text: J.title })] : []), ...J.ops.slice(0, max).map(row), ...(J.ops.length > max ? [el('p', { text: 'Liste limitée aux ' + max + ' premiers usinages. Les ' + J.ops.length + ' sont simulés en 3D.' })] : []), ...(J.ops.length ? [] : [el('p', { text: 'Aucun usinage dans ce fichier.' })])); }
  function checks() {
    const C = cur.build.checks, bad = C.filter(c => c.lvl !== 'info').length, lab = { erreur: 'Erreur', attention: 'Attention', info: 'Info' }; $('t-chk').querySelector('.n').textContent = bad || '';
    $('chk').replaceChildren(...(C.length ? C.map(c => { const o = cur.job.ops[c.op], b = el('button', { class: 'row chk', onclick: () => { if (o) select(c.op, false); if (c.p) pin(c.p); } }); b.append(el('i'), el('span', {}, el('b', { class: c.lvl, text: lab[c.lvl] + (o ? ' · ' + (c.op + 1) + '. ' + o.name : '') }), el('small', { text: c.msg }))); b.firstChild.style.setProperty('--k', c.lvl === 'erreur' ? 'var(--err)' : c.lvl === 'attention' ? 'var(--warn)' : 'var(--mut)'); return b; }) : [el('p', { text: 'Rien à signaler sur la géométrie de ce fichier. Cela ne garantit pas qu\'il est sûr sur la machine.' })]), el('h2', { text: 'Ce qui est contrôlé' }), el('p', { text: 'Trous et rainures qui se croisent, trous en double, perçages hors du panneau ou qui traversent, matière restante, ordre du calibrage, passage sous le panneau, diamètre et longueur des outils saisis.' }), el('h2', { text: 'Ce qui n\'est PAS contrôlé' }), el('p', { text: 'Ventouses, butées, volume de la tête et des autres outils, limites des axes : ces données sont dans la machine, pas dans le fichier. Le bouton « Zones sans ventouse » montre où l\'outil passe sous le panneau.' }));
  }
  function toolTab() {
    const T = tools(), P = params(), used = new Set(cur.job.ops.filter(o => o.tool && o.geo.some(g => !(g.dia > 0) && (g.k !== 'area' || o.kind === 'poche'))).map(o => String(o.tool))), here = new Map(); cur.job.ops.forEach(o => { const k = CNC.toolKey(o); if (k && o.geo.length && !here.has(k)) here.set(k, o); }); const all = [...new Set([...here.keys(), ...Object.keys(T), ...Object.keys(P)])].sort((a, b) => a.localeCompare(b, 'fr', { numeric: true })), miss = [...used].filter(t => !(T[t] > 0)).length; $('t-tool').querySelector('.n').textContent = miss || '';
    const out = [];
    if (cur.conn.id === 'gcode') {
      const S = cur.job.stock, f = (k, l, v) => el('div', { class: 'f' + (cur.job.needStock ? ' miss' : '') }, el('label', { for: 'st-' + k, text: l }), el('input', { id: 'st-' + k, type: 'number', step: 'any', min: '0', value: Math.round(v * 100) / 100 })), z = el('select', { id: 'st-z' }, el('option', { value: 'dessus', text: 'Dessus' }), el('option', { value: 'dessous', text: 'Dessous' })); z.value = cur.job.zero;
      out.push(el('h2', { text: 'Panneau' }), f('l', 'Longueur X (mm)', S.x1 - S.x0), f('b', 'Largeur Y (mm)', S.y1 - S.y0), f('t', 'Épaisseur Z (mm)', S.t), el('div', { class: 'f' }, el('label', { for: 'st-z', text: 'Zéro Z de la pièce' }), z), el('div', { class: 'act' }, el('button', { text: 'Appliquer', onclick: () => load(cur.name, cur.text, { keep: true, opt: { stock: { l: num($('st-l').value), b: num($('st-b').value), t: num($('st-t').value) }, zero: $('st-z').value } }) })));
    }
    if (cur.conn.id === 'woodwop' && !demoTools) {
      const miss = [...new Set(cur.job.ops.map(o => o.missing).filter(Boolean))], inp = el('input', { id: 'compf', type: 'file', multiple: '', accept: '.mpr', hidden: '', onchange: e => addComps([...e.target.files]) }), has = Object.keys(comps);
      if (miss.length || has.length) out.push(el('h2', { text: 'Composants woodWOP' }), miss.length ? el('p', { text: 'Il manque : ' + miss.join(', ') + '. Ces fichiers sont en général dans le dossier ML4 du PC de la CNC.' }) : null, has.length ? el('p', { text: 'Mémorisés : ' + has.join(', ') }) : null, el('div', { class: 'act' }, el('button', { text: 'Ajouter des composants (.mpr)', onclick: () => inp.click() }), has.length ? el('button', { text: 'Tout oublier', onclick: () => { comps = {}; saveComps(); load(cur.name, cur.text, { keep: true }); } }) : null, inp));
    }
    out.push(el('h2', { text: 'Outils et vitesses' }));
    if (demoTools) out.push(el('p', { text: 'Outils fictifs de l\'exemple. Avec un vrai fichier, la table de la machine choisie est utilisée.' }));
    else {
      const s = el('select', { id: 'prof', onchange: e => { mem.prof = e.target.value; save(); rebuild(true); } }, ...Object.keys(mem.profiles).map(p => el('option', { text: p }))); s.value = mem.prof;
      out.push(el('p', { text: 'Le programme ne contient souvent que le numéro d\'outil. Recopier ici les valeurs de la base d\'outils de la CNC : elles sont mémorisées sur cet ordinateur. Sans avance, une valeur estimée est utilisée. La longueur utile sert à détecter une collision du porte-outil.' }), el('div', { class: 'f', style: 'grid-template-columns:minmax(0,1fr) 180px' }, el('label', { for: 'prof', text: 'Machine' }), s),
        el('div', { class: 'f', style: 'grid-template-columns:minmax(0,1fr) auto' }, el('input', { id: 'pname', type: 'text', placeholder: 'Nom d\'une autre machine', 'aria-label': 'Nom d\'une autre machine' }), el('button', { text: 'Ajouter', onclick: () => { const n = $('pname').value.trim(); if (!n || Object.hasOwn(mem.profiles, n) || n === '__proto__') return; mem.profiles[n] = {}; mem.params[n] = {}; mem.prof = n; save(); rebuild(true); } })));
    }
    all.forEach((t, n) => {
      const o = here.get(t), own = /Ø/.test(t), K = o && o.cutting, miss = used.has(t) && !(T[t] > 0), q = P[t] || {}, g = o && o.geo[0];
      const box = (k, l, v, ph, set) => { const i = el('input', { id: k + '-' + n, type: 'number', step: 'any', min: '0', value: v > 0 ? v : '', placeholder: ph || '', onchange: e => { set(num(e.target.value)); if (!demoTools) save(); rebuild(true); } }); return el('div', { class: k === 'd' && miss ? 'miss' : '' }, el('label', { for: k + '-' + n, text: l }), i); };
      const put = k => v => { const r = P[t] || (P[t] = {}); if (v > 0) r[k] = v; else delete r[k]; if (!Object.keys(r).length) delete P[t]; };
      out.push(el('div', { class: 'tl' }, el('b', { text: own ? t : 'Outil ' + t }), el('small', { text: !o ? 'Non utilisé ici' : miss ? 'Diamètre à saisir' : o.name + (g && g.dia > 0 ? ' · ' + (o.kind === 'rainure' ? 'largeur ' : 'Ø') + fmt(g.dia) + ' selon le fichier' : '') }), el('div', { class: 'tg' },
        own ? null : box('d', 'Ø mm', T[t], '', v => { if (v > 0) T[t] = v; else delete T[t]; }), box('f', 'Avance m/min', q.f, K ? (K.feedSrc === 'fichier' ? fmt(K.feed) + ' (fichier)' : q.f ? '' : '≈ ' + fmt(K.feed)) : '', put('f')), box('s', 'Tr/min', q.s, K && K.rpmSrc === 'fichier' && K.rpm ? K.rpm + ' (fichier)' : '', put('s')), box('l', 'Long. utile mm', q.l, '', put('l')))));
    });
    if (!all.length) out.push(el('p', { text: 'Ce fichier donne lui-même les diamètres : rien à saisir.' }));
    if (!demoTools) { const c = el('button', { text: 'Copier la table', onclick: async () => { try { await navigator.clipboard.writeText(JSON.stringify({ machine: mem.prof, diametres: T, reglages: P }, null, 1)); c.textContent = 'Table copiée'; } catch (e) { c.textContent = 'Copie refusée'; } setTimeout(() => c.textContent = 'Copier la table', 1600); } }); out.push(el('div', { class: 'act' }, c)); }
    $('tool').replaceChildren(...out.filter(Boolean));
  }
  let codeFrom = 1; const LIM = 1200;
  function code() {
    const L = cur.text.split(/\r\n|\r|\n/), at = sel >= 0 ? cur.job.ops[sel].line : 1; codeFrom = Math.max(1, Math.min(at - 200, L.length - LIM + 1)); const o = cur.job.ops[sel], hit = n => o && (n >= o.line && n <= o.end || o.extra && n >= o.extra[0] && n <= o.extra[1]);
    $('code').replaceChildren(...L.slice(codeFrom - 1, codeFrom - 1 + LIM).map((s, i) => { const n = codeFrom + i; return el('div', { 'data-n': n, class: hit(n) ? 'hl' : '', text: s }); }), ...(L.length > LIM ? [el('p', { text: 'Lignes ' + codeFrom + ' à ' + Math.min(L.length, codeFrom + LIM - 1) + ' sur ' + L.length + '. Choisir un usinage pour afficher sa partie du code.', style: 'padding:0 12px' })] : []));
    if (o && !$('code').hidden) { const h = $('code').querySelector('[data-n="' + o.line + '"]'); if (h) h.scrollIntoView({ block: 'center' }); }
  }
  $('code').addEventListener('click', e => { const d = e.target.closest('[data-n]'); if (!d) return; const n = +d.dataset.n, i = cur.job.ops.findIndex(o => n >= o.line && n <= o.end || o.extra && n >= o.extra[0] && n <= o.extra[1]); if (i >= 0) select(i, false); });
  function select(i, toggle) {
    sel = toggle && sel === i ? -1 : i; if (V) { V.sel = sel; V.draw(); }
    document.querySelectorAll('#ops .row').forEach(r => r.classList.toggle('sel', +r.dataset.op === sel)); const r = document.querySelector('#ops .row.sel'); if (r && !$('ops').hidden) r.scrollIntoView({ block: 'nearest' }); code();
  }
  const TABS = [...document.querySelectorAll('#tabs button')];
  const tab = b => { TABS.forEach(t => { const on = t === b; t.setAttribute('aria-selected', on); t.tabIndex = on ? 0 : -1; $(t.getAttribute('aria-controls')).hidden = !on; }); if (cur && b.id === 't-code') code(); };
  TABS.forEach((b, i) => { b.addEventListener('click', () => tab(b)); b.addEventListener('keydown', e => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (d) { const n = TABS[(i + d + TABS.length) % TABS.length]; tab(n); n.focus(); } }); });

  /* ---------- Lecture ---------- */
  const stat = el('div', { id: 'stat', 'aria-live': 'off', style: 'font-size:14px;color:var(--mut);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-height:1.45em' }); $('tl').parentNode.prepend(stat, el('div', { id: 'hud' })); new ResizeObserver(() => { $('opts').style.bottom = $('play').offsetHeight + 10 + 'px'; }).observe($('play'));
  const toolName = m => { const o = cur.job.ops[m.op], miss = o.tool && !(tools()[o.tool] > 0) && !(o.geo[0] && o.geo[0].dia > 0); return ' · ' + (o.kind === 'rainure' ? 'lame, largeur ' : o.kind === 'percage' || o.kind === 'chant' ? 'mèche Ø' : 'fraise Ø') + fmt(m.r * 2) + (o.tool ? ' (outil ' + o.tool + (miss ? ', diamètre à saisir' : '') + ')' : ''); };
  function status() { const m = V && cur && cur.build.moves[V.index(V.time)]; stat.textContent = m ? (m.op + 1) + '. ' + cur.job.ops[m.op].name + (m.note ? ' · ' + m.note : '') + toolName(m) : cur ? 'Pièce terminée' : ''; hud(m); }
  function hud(m) {
    const h = $('hud'), p = V && V.tipPos(), o = m && cur.job.ops[m.op]; if (!m || !p) return h.replaceChildren(); const K = o.cutting, L = [];
    L.push(['Avance', m.k === 'move' ? 'rapide' : fmt(m.dur > .0011 ? Math.hypot(m.b[0] - m.a[0], m.b[1] - m.a[1], m.b[2] - m.a[2]) / m.dur * .06 : K.feed) + ' m/min' + (K.feedSrc === 'estimé' ? ' ≈' : '')], ['Rotation', K.rpm ? K.rpm + ' tr/min' : o.spin || 'à saisir'], ['X', p[0].toFixed(1)], ['Y', p[1].toFixed(1)], ['Z', p[2].toFixed(1)], ['Reste', dur(Math.max(0, cur.build.total - V.time))]);
    h.replaceChildren(...L.map(([a, b]) => el('div', {}, el('span', { text: a }), el('b', { text: b.replace('.', ',') }))));
  }
  function run() { V.sel = -1; $('go').textContent = 'Pause'; const on = playing; playing = performance.now(); if (!on) requestAnimationFrame(step); }
  function playFrom(i) {                                   // clic sur une étape : lecture 2 s avant son début
    select(i, false); const o = cur.job.ops[i]; if (!V || !(o.t0 >= 0)) return;
    pin(null); aim = i; V.seek(Math.max(0, o.t0 - 2 * $('spd').value)); run();
  }
  function stop() { playing = 0; aim = -1; $('go').textContent = 'Lire'; if (cur) status(); }
  function step(t) { if (!playing) return; const dt = Math.max(0, Math.min(.1, (t - playing) / 1000)); playing = Math.max(1, t); V.seek(V.time + dt * $('spd').value); $('tl').value = 1000 * V.time / cur.build.total; follow(); status(); if (V.time >= cur.build.total) return stop(); requestAnimationFrame(step); }
  function follow() { const i = V.index(V.time), m = cur.build.moves[i]; if (m && m.op >= aim) aim = -1; if (m && m.op !== sel && playing && aim < 0) { sel = m.op; document.querySelectorAll('#ops .row').forEach(r => r.classList.toggle('sel', +r.dataset.op === sel)); const r = document.querySelector('#ops .row.sel'); if (r && !$('ops').hidden) r.scrollIntoView({ block: 'nearest' }); if (!$('code').hidden) code(); } }
  $('go').addEventListener('click', () => { if (!V || !cur || !cur.build.moves.length) return; if (playing) return stop(); if (V.time >= cur.build.total) V.seek(0); run(); });
  $('tl').addEventListener('input', e => { if (!V || !cur) return; stop(); V.seek(cur.build.total * e.target.value / 1000); status(); });

  /* ---------- Commandes ---------- */
  [['iso', '3D'], ['dessus', 'Dessus'], ['dessous', 'Dessous'], ['avant', 'Avant'], ['droite', 'Droite']].forEach(([k, l]) => $('views').append(el('button', { text: l, onclick: () => V && cur && V.view(k) })));
  const tog = (id, f) => $(id).addEventListener('click', e => { const on = e.currentTarget.getAttribute('aria-pressed') !== 'true'; e.currentTarget.setAttribute('aria-pressed', on); if (V) { f(on); V.draw(); } });
  tog('oPath', on => V.paths = on); tog('oTint', on => V.tint = on ? 1 : 0); tog('oRaw', on => { V.rawView = on; }); tog('oLow', on => { V.low = on; if (on) V.view('dessous'); }); tog('oFol', on => { pin(null); V.setFollow(on); });
  if (V) V.onPick = i => { select(i, false); };
  $('conn').append(el('option', { value: '', text: 'Format automatique' }), ...CNC.connectors.map(c => el('option', { value: c.id, text: c.nom + (c.etat === 'Expérimental' ? ' – expérimental' : '') }))); $('conn').addEventListener('change', () => { if (cur && !demoTools) load(cur.name, cur.text, { opt: cur.opt }); });
  $('demo').append(...Object.entries(CNC.samples).map(([k]) => el('option', { value: k, text: 'Exemple ' + CNC.connectors.find(c => c.id === k).nom.split(' ')[0] }))); $('demo').addEventListener('change', e => { const k = e.target.value; if (k) demo(k); });
  function demo(k) { const s = CNC.samples[k]; load(s.name, s.text, { demo: true, tools: s.tools, opt: { stock: s.stock, zero: s.zero } }); $('demo').value = k; }
  const readFile = async f => { if (!f) return; if (f.size > 40e6) return fail('Fichier trop volumineux (plus de 40 Mo).'); loadBytes(f.name, await f.arrayBuffer()); };
  $('pick').addEventListener('change', e => { readFile(e.target.files[0]); e.target.value = ''; });
  let dd = 0; addEventListener('dragenter', e => { e.preventDefault(); dd++; $('drop').hidden = false; }); addEventListener('dragover', e => e.preventDefault()); addEventListener('dragleave', () => { if (--dd <= 0) { dd = 0; $('drop').hidden = true; } });
  addEventListener('drop', e => { e.preventDefault(); dd = 0; $('drop').hidden = true; const f = e.dataTransfer.files[0]; if (f && window.desktop) window.desktop.openDropped(f).then(ok => { if (!ok) readFile(f); }); else readFile(f); });

  /* ---------- Application Windows ---------- */
  const D = window.desktop;
  if (D) {
    $('watch').hidden = false; $('open').addEventListener('click', () => D.open());
    D.onFile(f => { const near = {}; for (const k in f.near || {}) near[k] = decode(f.near[k]); loadBytes(f.name, f.data, f.reload, near); });
    $('watch').addEventListener('click', async e => { const on = e.currentTarget.getAttribute('aria-pressed') !== 'true', b = e.currentTarget; b.setAttribute('aria-pressed', await D.watch(on)); });
    D.onUpdate(u => { $('upd').hidden = false; $('updt').textContent = u.text; $('updb').hidden = !u.ready; if (u.hide) setTimeout(() => { $('upd').hidden = true; }, 4000); }); $('updb').addEventListener('click', () => D.install()); D.version().then(v => { document.querySelector('h1').title = 'Version ' + v; });
  } else $('open').addEventListener('click', () => $('pick').click());

  /* ---------- Démarrage (reprend le fichier ouvert si la page se recharge) ---------- */
  const hot = window.claude && window.claude.hot, start = d => { if (d && d.text) load(d.name, d.text, { opt: d.opt }); else demo('woodwop'); if (D) D.ready(); };
  if (hot && hot.snapshot) hot.snapshot(() => cur && !demoTools && cur.text.length < 2e6 ? { name: cur.name, text: cur.text, opt: cur.opt } : {});
  if (hot && hot.ready) hot.ready(start); else start((hot && hot.data) || {});
  window.VisuCNC = { get state() { return cur; }, viewer: V, load, demo };
})();
