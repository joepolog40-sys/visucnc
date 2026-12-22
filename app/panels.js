/* VisuCNC — panneau de droite : usinages, contrôles, outils, code et fiche de l'étape.
   « app » vient de ui.js : fichier ouvert, réglages et actions de lecture. */
(function () {
  'use strict';
  const { $, el, svg, time } = CNC.dom;
  const fr = CNC.fr;
  const num = s => parseFloat(String(s).replace(',', '.'));
  const TONE = { erreur: 'var(--err)', attention: 'var(--warn)', info: 'var(--mut)' };
  const list = (a, max) => a.slice(0, max).join(', ') + (a.length > max ? '…' : '');

  /* Guillemets jamais séparés de leur mot en fin de ligne. */
  const quotes = s => s.replace(/« /g, '«\u00a0').replace(/ »/g, '\u00a0»');

  CNC.panels = function (app) {
    /* ---------- Usinages ---------- */
    function row(op, i) {
      const g = op.geo[0];
      const facts = [
        op.geo.length > 1 ? op.geo.length + ' trous' : '',
        op.depth > 0 ? 'profondeur ' + fr(op.depth) : '',
        op.tool ? 'outil ' + op.tool : g && g.dia ? 'Ø' + fr(g.dia) : '',
        op.flip ? 'pièce retournée' : '',
        op.stop ? op.info : '',
        op.sub
      ];
      const warn = app.cur.build.checks.find(c => c.op === i && c.lvl !== 'info');
      const state = op.unsupported
        ? el('small', { class: 'bad', text: op.missing ? 'Non simulé : il manque ' + op.missing : 'Non simulé' })
        : op.off
          ? el('small', { text: 'Désactivé dans le programme' })
          : null;
      const b = el(
        'button',
        {
          class: 'row' + (op.off ? ' off' : '') + (i === app.sel ? ' sel' : ''),
          'data-op': i,
          title: 'Lire à partir de 2 secondes avant cette étape',
          onclick: () => app.playFrom(i)
        },
        el('i', { style: '--k:' + app.color(op.kind) }),
        el(
          'span',
          {},
          el(
            'span',
            { class: 'head' },
            el('b', { text: i + 1 + '. ' + op.name }),
            warn && !op.unsupported
              ? el('em', {
                  class: warn.lvl,
                  text: warn.lvl === 'erreur' ? 'erreur' : op.assumed ? 'supposé' : 'à vérifier'
                })
              : null,
            op.time > 0 ? el('span', { text: op.stop ? 'manuel' : time(op.time) }) : null
          ),
          el('small', { text: facts.filter(Boolean).join(', ').replaceAll(' · ', ', ') }),
          state
        )
      );
      return b;
    }
    function ops() {
      const { job, build } = app.cur;
      const max = 1500;
      const out = [];
      if (!job.ops.length) out.push(el('p', { text: 'Aucun usinage dans ce fichier.' }));
      else {
        out.push(el('p', { text: 'Durée estimée : ' + time(build.cycle) + ", sans les changements d'outil." }));
        if (job.title) out.push(el('p', { text: job.title }));
        out.push(...job.ops.slice(0, max).map(row));
        if (job.ops.length > max)
          out.push(
            el('p', { text: `Liste limitée aux ${max} premiers usinages. Les ${job.ops.length} sont simulés en 3D.` })
          );
      }
      $('ops').replaceChildren(...out);
    }
    /* Met en évidence l'étape choisie et la garde visible. */
    function mark() {
      let on = null;
      document.querySelectorAll('#ops .row').forEach(r => {
        const hit = +r.dataset.op === app.sel;
        r.classList.toggle('sel', hit);
        if (hit) on = r;
      });
      if (on && !$('ops').hidden) on.scrollIntoView({ block: 'nearest' });
    }

    /* ---------- Contrôles ---------- */
    /* Quoi faire (toujours visible), puis pourquoi et chiffres de l'étape au clic. */
    function more(msg, op, shape) {
      const advice = CNC.advice(msg);
      const T = app.tools();
      const facts = [];
      if (op) {
        const K = op.cutting || {};
        const g = op.geo[0] || {};
        if (op.tool) facts.push('outil ' + op.tool);
        if (g.d || g.dia)
          facts.push(
            'Ø' + fr(g.d || g.dia) + (g.dia > 0 ? ' (fichier)' : T[op.tool] > 0 ? ' (vos outils)' : ' (supposé)')
          );
        if (op.limit < 1e3) facts.push('fraise Ø' + fr(op.limit) + ' au maximum');
        if (op.depth > 0) facts.push('profondeur ' + fr(op.depth) + ' sur ' + fr(app.cur.job.stock.t) + ' mm');
        if (K.feed) facts.push('avance ' + fr(K.feed) + ' m/min' + (K.feedSrc === 'estimé' ? ' (estimée)' : ''));
        facts.push('ligne ' + op.line);
      }
      if (shape && shape.k === 'cyl') {
        const d = 'outil Ø' + fr(2 * shape.r);
        const t = Object.keys(T).filter(k => Math.abs(T[k] - 2 * shape.r) < 0.05);
        facts.push(t.length ? d + ' dans votre table : ' + t.join(', ') : 'aucun ' + d + ' dans votre table');
      }
      return [
        advice ? el('small', { class: 'fix', text: 'À faire : ' + quotes(advice.fix) }) : null,
        advice ? el('small', { class: 'why', text: 'Pourquoi : ' + quotes(advice.why) }) : null,
        facts.length ? el('small', { class: 'why', text: 'Détails : ' + facts.join(', ') }) : null,
        advice || facts.length ? el('small', { class: 'mi', text: 'Plus de détails' }) : null
      ];
    }
    function issue(lvl, title, text, details, go) {
      const b = el(
        'button',
        {
          class: 'row issue',
          'aria-expanded': 'false',
          onclick: () => {
            document.querySelectorAll('#chk .row').forEach(r => r.setAttribute('aria-expanded', r === b));
            go();
          }
        },
        el('i', { style: '--k:' + TONE[lvl] }),
        el(
          'span',
          {},
          el('b', { class: lvl, text: title }),
          el('small', { class: 'say', text: quotes(text) }),
          ...details
        )
      );
      return b;
    }
    /* Écarts avec le dessin STEP. */
    function gaps() {
      const step = app.step;
      if (!step) return [];
      const head = el('h2', { text: 'Comparaison avec ' + step.name });
      if (!step.res) return [head, el('p', { class: 'bad', text: 'Comparaison impossible : ' + step.error })];
      const name = { erreur: 'Écart', attention: 'À vérifier', info: 'Info' };
      const L = step.res.list;
      const bad = L.filter(d => d.lvl === 'erreur').length;
      const warn = L.filter(d => d.lvl === 'attention').length;
      const sum = [bad ? bad + (bad > 1 ? ' écarts' : ' écart') : '', warn ? warn + ' à vérifier' : ''].filter(Boolean);
      return [
        head,
        el('p', {
          text: sum.length
            ? sum.join(', ') + '. En rouge dans la vue 3D.'
            : 'Aucun écart trouvé sur les perçages, découpes, poches et rainures comparés.'
        }),
        ...L.map(d => {
          const op = d.op >= 0 ? app.cur.job.ops[d.op] : null;
          return issue(d.lvl, name[d.lvl], d.text, more(d.text, op, d.shape), () => app.showGap(d));
        }),
        el('p', {
          text:
            'Non comparés : formes libres' +
            (step.res.skip ? ' (' + step.res.skip + ' dans ce dessin)' : '') +
            ' et rainures de chant. Les angles laissés ronds par la fraise sont ignorés.' +
            (app.cur.build.unknown.length ? " Un diamètre d'outil manque encore, ce qui peut fausser les bords." : '')
        }),
        el('h2', { text: 'Contrôles du programme' })
      ];
    }
    function checks() {
      const seen = new Map();
      const L = [];
      app.cur.build.checks.forEach(c => {
        const q = c.lvl !== 'erreur' && c.op >= 0 && seen.get(c.msg);
        if (q) return q.also.push(c.op + 1);
        const d = { ...c, also: [] };
        seen.set(c.msg, d);
        L.push(d);
      });
      const name = { erreur: 'Erreur', attention: 'Attention', info: 'Info' };
      const count = a => a.filter(c => c.lvl !== 'info').length;
      const n = count(L) + (app.step && app.step.res ? count(app.step.res.list) : 0);
      $('t-chk').querySelector('.n').textContent = n || '';
      $('chk').replaceChildren(
        ...gaps(),
        ...L.map(c => {
          const op = app.cur.job.ops[c.op];
          const also = c.also.length
            ? (c.also.length > 1 ? ' (aussi étapes ' : ' (aussi étape ') + list(c.also, 12) + ')'
            : '';
          return issue(
            c.lvl,
            name[c.lvl] + (op ? ', étape ' + (c.op + 1) + ' : ' + op.name : ''),
            c.msg + also,
            more(c.msg, op),
            () => op && app.playAt(c.op, c.p)
          );
        }),
        L.length
          ? ''
          : el('p', {
              text: "Rien à signaler sur la géométrie de ce fichier. Cela ne garantit pas qu'il est sûr sur la machine."
            }),
        el('h2', { text: 'Ce qui est contrôlé' }),
        el('p', {
          text: 'Trous et rainures qui se croisent, trous en double, perçages hors du panneau ou qui traversent, matière restante, ordre du calibrage, passage sous le panneau, diamètre et longueur des outils saisis.'
        }),
        el('h2', { text: "Ce qui n'est pas contrôlé" }),
        el('p', {
          text: "Ventouses, butées, volume de la tête, limites des axes : ces données sont dans la machine, pas dans le fichier. Affichage, puis « Zones sans ventouse », montre où l'outil passe sous le panneau."
        })
      );
    }

    /* ---------- Outils ---------- */
    function stockForm() {
      const S = app.cur.job.stock;
      const field = (k, label, v) =>
        el(
          'div',
          { class: 'f' + (app.cur.job.needStock ? ' miss' : '') },
          el('label', { for: 'st-' + k, text: label }),
          el('input', { id: 'st-' + k, type: 'number', step: 'any', min: '0', value: Math.round(v * 100) / 100 })
        );
      const zero = el(
        'select',
        { id: 'st-z' },
        el('option', { value: 'dessus', text: 'Dessus' }),
        el('option', { value: 'dessous', text: 'Dessous' })
      );
      zero.value = app.cur.job.zero;
      const apply = () => {
        const [l, b, t] = ['l', 'b', 't'].map(k => num($('st-' + k).value));
        app.reload({ stock: { l, b, t }, zero: zero.value });
      };
      return [
        el('h2', { text: 'Panneau' }),
        field('l', 'Longueur X (mm)', S.x1 - S.x0),
        field('b', 'Largeur Y (mm)', S.y1 - S.y0),
        field('t', 'Épaisseur Z (mm)', S.t),
        el('div', { class: 'f' }, el('label', { for: 'st-z', text: 'Zéro Z de la pièce' }), zero),
        el('div', { class: 'act' }, el('button', { text: 'Appliquer', onclick: apply }))
      ];
    }
    function components() {
      const miss = [...new Set(app.cur.job.ops.map(o => o.missing).filter(Boolean))];
      const has = app.components();
      if (!miss.length && !has.length) return [];
      const input = el('input', {
        type: 'file',
        multiple: '',
        accept: '.mpr',
        hidden: '',
        onchange: e => app.addComponents([...e.target.files])
      });
      return [
        el('h2', { text: 'Composants woodWOP' }),
        miss.length
          ? el('p', {
              text: `Il manque : ${miss.join(', ')}. Ces fichiers sont en général dans le dossier ML4 du PC de la CNC.`
            })
          : null,
        has.length ? el('p', { text: 'Mémorisés : ' + has.join(', ') }) : null,
        el(
          'div',
          { class: 'act' },
          el('button', { text: 'Ajouter des composants (.mpr)', onclick: () => input.click() }),
          has.length ? el('button', { text: 'Tout oublier', onclick: () => app.addComponents(null) }) : null,
          input
        )
      ];
    }
    function machine() {
      const pick = el(
        'select',
        { id: 'prof', onchange: e => app.useMachine(e.target.value) },
        ...app.machines().map(p => el('option', { text: p }))
      );
      pick.value = app.machine();
      const name = el('input', {
        type: 'text',
        placeholder: "Nom d'une autre machine",
        'aria-label': "Nom d'une autre machine"
      });
      return [
        el('p', {
          text: "Le programme ne contient souvent que le numéro d'outil. Recopier ici la base d'outils de la CNC : elle reste mémorisée sur cet ordinateur. Les valeurs grises sont estimées ou viennent du fichier. La longueur utile sert à détecter une collision du porte-outil."
        }),
        el('div', { class: 'f' }, el('label', { for: 'prof', text: 'Machine' }), pick),
        el(
          'div',
          { class: 'f' },
          name,
          el('button', { text: 'Ajouter', onclick: () => app.useMachine(name.value.trim(), true) })
        )
      ];
    }
    function toolRow(key, n, op, needed) {
      const T = app.tools();
      const P = app.params();
      const own = /Ø/.test(key); // mèche connue par son diamètre, sans numéro d'outil
      const set = P[key] || {};
      const K = op && op.cutting;
      const g = op && op.geo[0];
      const miss = needed && !(T[key] > 0);
      const cell = (id, label, value, hint, put) =>
        el(
          'td',
          { class: id === 'd' && miss ? 'miss' : '' },
          el('input', {
            id: id + '-' + n,
            type: 'number',
            step: 'any',
            min: '0',
            'aria-label': label + ', ' + key,
            value: value > 0 ? value : '',
            placeholder: hint,
            onchange: e => {
              put(num(e.target.value));
              app.saveTools();
            }
          })
        );
      const setting = k => v => {
        const r = P[key] || (P[key] = {});
        if (v > 0) r[k] = v;
        else delete r[k];
        if (!Object.keys(r).length) delete P[key];
      };
      const what = !op ? 'Non utilisé ici' : miss ? 'Diamètre à saisir' : op.name;
      return el(
        'tr',
        {},
        el('td', {}, key.replace('.', ','), el('small', { class: miss ? 'bad' : '', text: what })),
        own
          ? el('td')
          : cell('d', 'Diamètre', T[key], g && g.dia > 0 ? fr(g.dia) : '', v => {
              if (v > 0) T[key] = v;
              else delete T[key];
            }),
        cell('f', 'Avance', set.f, K && !set.f ? fr(K.feed) : '', setting('f')),
        cell('s', 'Tours par minute', set.s, K && K.rpmSrc === 'fichier' && K.rpm ? String(K.rpm) : '', setting('s')),
        cell('l', 'Longueur utile', set.l, '', setting('l'))
      );
    }
    function tools() {
      const { job, conn } = app.cur;
      const T = app.tools();
      const P = app.params();
      const needsDia = o => o.geo.some(g => !(g.dia > 0) && (g.k !== 'area' || o.kind === 'poche'));
      const used = new Set(job.ops.filter(o => o.tool && needsDia(o)).map(o => String(o.tool)));
      const here = new Map();
      job.ops.forEach(o => {
        const k = CNC.toolKey(o);
        if (k && o.geo.length && !here.has(k)) here.set(k, o);
      });
      const sorted = a => a.sort((x, y) => x.localeCompare(y, 'fr', { numeric: true }));
      const rest = [...new Set([...Object.keys(T), ...Object.keys(P)])].filter(k => !here.has(k));
      const all = [...sorted([...here.keys()]), ...sorted(rest)]; // d'abord ceux du programme
      const missing = [...used].filter(t => !(T[t] > 0)).length;
      $('t-tool').querySelector('.n').textContent = missing || '';
      const out = [];
      if (conn.id === 'gcode') out.push(...stockForm());
      if (conn.id === 'woodwop' && !app.demo) out.push(...components());
      out.push(el('h2', { text: 'Outils et vitesses' }));
      if (app.demo)
        out.push(el('p', { text: "Outils fictifs de l'exemple. Un vrai fichier utilise la table de la machine." }));
      else out.push(...machine());
      if (all.length)
        out.push(
          el(
            'table',
            { class: 'tools' },
            el(
              'thead',
              {},
              el(
                'tr',
                {},
                ...['Outil', 'Ø mm', 'Avance m/min', 'Tours/min', 'Long. mm'].map(t => el('th', { text: t }))
              )
            ),
            el('tbody', {}, ...all.map((k, i) => toolRow(k, i, here.get(k), used.has(k))))
          )
        );
      else out.push(el('p', { text: 'Ce fichier donne lui-même les diamètres : rien à saisir.' }));
      if (!app.demo) {
        const copy = el('button', {
          text: 'Copier la table',
          onclick: async () => {
            const text = JSON.stringify({ machine: app.machine(), diametres: T, reglages: P }, null, 1);
            const ok = await navigator.clipboard.writeText(text).then(
              () => true,
              () => false
            );
            copy.textContent = ok ? 'Table copiée' : 'Copie refusée';
            setTimeout(() => (copy.textContent = 'Copier la table'), 1600);
          }
        });
        out.push(el('div', { class: 'act' }, copy));
      }
      $('tool').replaceChildren(...out.filter(Boolean));
    }

    /* ---------- Code ---------- */
    const LIM = 1200; // lignes affichées à la fois
    const owns = (o, n) => (n >= o.line && n <= o.end) || (o.extra && n >= o.extra[0] && n <= o.extra[1]);
    function code() {
      const { cur } = app;
      const L = cur.text.split(/\r\n|\r|\n/);
      const o = cur.job.ops[app.sel];
      const from = Math.max(1, Math.min((o ? o.line : 1) - 200, L.length - LIM + 1));
      if (cur.explain === undefined) cur.explain = cur.conn.explain && L.length < 60000 ? cur.conn.explain(L) : null;
      const rows = L.slice(from - 1, from - 1 + LIM).map((text, i) => {
        const n = from + i;
        const note = cur.explain && cur.explain[n - 1];
        const cls = (o && owns(o, n) ? 'hl' : '') + (/^\s*[<[\]]/.test(text) ? ' hd' : '');
        return el('div', { 'data-n': n, class: cls }, el('span', { text }), note ? el('em', { text: note }) : null);
      });
      if (L.length > LIM)
        rows.push(
          el('p', {
            text: `Lignes ${from} à ${Math.min(L.length, from + LIM - 1)} sur ${L.length}. Choisir un usinage pour afficher sa partie du code.`
          })
        );
      $('code').replaceChildren(...rows);
      const at = o && !$('code').hidden && $('code').querySelector('[data-n="' + o.line + '"]');
      if (at) at.scrollIntoView({ block: 'center' });
    }
    $('code').addEventListener('click', e => {
      const d = e.target.closest('[data-n]');
      if (!d) return;
      const i = app.cur.job.ops.findIndex(o => owns(o, +d.dataset.n));
      if (i >= 0) app.select(i);
    });

    /* ---------- Fiche de l'étape ---------- */
    /* Coupe du panneau à l'échelle, avec l'usinage. */
    function section(op) {
      const T = app.cur.job.stock.t;
      const W = 132;
      const h = Math.min(56, Math.max(22, T * 2.2));
      const k = h / T;
      const y0 = 30;
      const g = op.geo[0];
      const d = g.d || g.dia || 6;
      const dep = op.depth;
      const fill = app.color(op.kind);
      const s = svg('svg', {
        viewBox: `0 0 ${W} 104`,
        width: W,
        height: 104,
        role: 'img',
        'aria-label': 'Coupe du panneau'
      });
      s.append(svg('rect', { x: 6, y: y0, width: W - 12, height: h, fill: '#dbba8c', stroke: '#785a37' }));
      if (op.kind === 'chant') {
        const w = g.w || d;
        const y = y0 + h - (g.p[2] + w / 2) * k;
        s.append(svg('rect', { x: 6, y, width: Math.min(W - 24, dep * k), height: w * k, fill }));
      } else if (g.k === 'bevel') {
        const a = (g.tilt * Math.PI) / 180;
        const x0 = W / 2 - 16;
        const z = dep * k;
        const x1 = x0 + Math.tan(a) * z;
        const w = Math.max(3, g.nb * k);
        const P = [
          [x0, y0],
          [x1, y0 + z],
          [x1 + w * Math.cos(a), y0 + z - w * Math.sin(a)],
          [x0 + w / Math.cos(a), y0]
        ];
        s.append(svg('polygon', { points: P.map(q => q.join(',')).join(' '), fill }));
      } else {
        const under = !op.flip && ((g.k === 'hole' && g.dir[2] > 0) || g.face === 'bottom');
        const rim = g.k === 'path' && g.comp && op.calib; // calibrage : au bord du panneau
        const w = Math.max(5, Math.min(rim ? 16 : 46, g.k === 'area' && g.pocket ? 46 : d * k));
        const x = rim ? W - 6 - Math.max(4, op.calib[1] * k) : W / 2 - w / 2;
        const z = Math.min(h + 12, dep * k);
        s.append(svg('rect', { x, y: under ? y0 + h - z : y0, width: w, height: z, fill, 'fill-opacity': 0.85 }));
      }
      const rest = T - dep;
      const label = (y, text) =>
        s.append(svg('text', { x: W / 2, y, 'text-anchor': 'middle', 'font-size': 12, fill: 'currentColor', text }));
      label(20, (op.kind === 'chant' ? 'chant, ' : '') + 'prof. ' + fr(dep) + ' mm');
      label(
        Math.min(100, y0 + h + 20),
        op.kind === 'chant'
          ? 'à Z ' + fr(g.p[2]) + ' sur ' + fr(T)
          : rest > 0.01
            ? 'reste ' + fr(rest) + ' sur ' + fr(T)
            : rest < -0.01
              ? 'dépasse de ' + fr(-rest) + ' dessous'
              : 'traverse'
      );
      return s;
    }
    /* Premier point de l'usinage, tel qu'on le lirait dans le programme. */
    function start(op) {
      const g = op.geo[0];
      if (g.p) return g.p;
      if (g.k === 'bevel') return g.a;
      if (g.pts) return g.pts[0];
      const P = op.kind === 'rainure' ? [g.poly[0], g.poly[3]] : g.poly;
      return [0, 1].map(i => P.reduce((a, v) => a + v[i], 0) / P.length);
    }
    function facts(op) {
      const K = op.cutting;
      const g = op.geo[0];
      const from = { fichier: 'fichier', table: 'vos outils', estimé: 'estimé' };
      const slot = op.kind === 'rainure';
      const known = g.dia > 0 || app.tools()[op.tool] > 0;
      const out = [];
      const add = (name, value, note, bad) =>
        out.push(
          el(
            'div',
            {},
            el('dt', { text: name }),
            el('dd', {}, el('b', { text: value }), note ? el('small', { class: bad ? 'bad' : '', text: note }) : null)
          )
        );
      if (op.tool) add('Outil', String(op.tool));
      add(
        slot ? 'Largeur' : 'Diamètre',
        fr(g.d || g.dia || 0) + ' mm',
        g.k === 'slit'
          ? 'cote Lamello'
          : g.dia > 0
            ? 'fichier'
            : known
              ? 'vos outils'
              : op.limit < 1e3
                ? 'supposé, max. ' + fr(op.limit)
                : 'provisoire, à saisir',
        !known
      );
      if (g.k === 'bevel') add('Inclinaison', fr(g.tilt) + '°', 'depuis la verticale');
      add('Avance', fr(K.feed) + ' m/min', from[K.feedSrc]);
      if (K.rpm) add('Rotation', K.rpm + ' tr/min', from[K.rpmSrc]);
      else add('Rotation', op.spin || 'inconnue', op.spin ? 'fichier' : "base d'outils");
      add('Durée', time(op.time));
      if (op.flip) add('Face', "l'autre face");
      if (op.calib) {
        const even = new Set(op.calib).size === 1;
        if (even) add('Enlève', fr(op.calib[0]) + ' mm par côté');
        else add('Enlève', op.calib.map(fr).join(' / ') + ' mm', 'gauche, droite, devant, derrière');
      } else {
        const p = start(op);
        const name = op.holes > 1 ? op.holes + ' trous dès' : g.k === 'area' && !slot ? 'Centre' : 'Départ';
        add(name, 'X ' + fr(p[0]) + '  Y ' + fr(p[1]));
      }
      return el('div', { class: 'facts' }, section(op), el('dl', {}, ...out));
    }
    let shown = -1;
    function card(force) {
      const i = app.sel;
      if (i === shown && !force) return;
      shown = i;
      const op = app.cur && app.cur.job.ops[i];
      $('card').hidden = !op;
      if (!op) return;
      $('card').replaceChildren(
        el('h2', { text: i + 1 + '. ' + op.name }),
        op.geo[0] && op.cutting && op.depth > 0 ? facts(op) : '',
        ...app.cur.build.checks
          .filter(c => c.op === i)
          .slice(0, 4)
          .map(c =>
            c.p
              ? el('button', { class: 'pb ' + c.lvl, text: c.msg, onclick: () => app.playAt(i, c.p) })
              : el('p', { class: 'pb ' + c.lvl, text: c.msg })
          )
      );
    }

    /* Frise : une couleur par étape, largeur = durée. */
    function strip() {
      const { job, build } = app.cur;
      const T = build.total;
      const show = T > 0 && job.ops.length <= 600;
      const bad = new Set(build.checks.filter(c => c.lvl === 'erreur').map(c => job.ops[c.op]));
      $('strip').replaceChildren(
        ...(show ? job.ops : [])
          .filter(o => o.time > 0)
          .map(o => {
            const x = (100 * build.moves[o.first].t0) / T;
            const w = (100 * o.time) / T;
            return el('i', {
              class: bad.has(o) ? 'bad' : '',
              style: `left:${x}%;width:${w}%;--k:${app.color(o.kind)}`
            });
          })
      );
    }

    return { ops, mark, checks, tools, code, card, strip };
  };
})();
