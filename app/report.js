/* VisuCNC — signalement d'un problème : prépare une demande GitHub avec la description, le contexte et le fichier compressé.
   Rien n'est envoyé ici : l'utilisateur relit et valide lui-même sur GitHub. */
(function (root) {
  'use strict';
  const CNC = root.CNC, REPO = 'https://github.com/joepolog40-sys/visucnc/issues/new', MAX = 7600;
  CNC.reportKinds = ['Usinage manquant', 'Mauvaise position ou dimension', 'Mauvais outil ou mauvaise vitesse', 'Fausse alerte ou erreur non détectée', 'Fichier refusé', 'Autre'];
  const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  const pack = async u => b64(new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(new CompressionStream('deflate-raw'))).arrayBuffer()));
  const fence = (s, t) => '```' + (t || '') + '\n' + String(s).replace(/```/g, "'''") + '\n```', cut = (s, n) => { s = String(s || ''); return s.length > n ? s.slice(0, n) + '…' : s; };
  /* r = { kind, text, name, raw, file, step, job, build, tools, params, version, format, error } */
  CNC.report = async function (r) {
    const o = r.job && r.step >= 0 ? r.job.ops[r.step] : null, L = [], add = (a, b) => { if (b) L.push('**' + a + ' :** ' + b); };
    const title = '[' + r.kind + '] ' + cut(r.name, 60) + (o ? ' · étape ' + (r.step + 1) + ' ' + cut(o.name, 40) : '');
    add('Problème', r.kind); L.push('', cut(r.text, 1500) || '(pas de description)', '');
    if (o) add('Étape', (r.step + 1) + '. ' + o.name + ' · ligne ' + o.line + (o.unsupported ? ' · non simulée' : o.assumed ? ' · supposée' : ''));
    add('Version', (r.version || 'page web') + ' · ' + (r.format || 'format inconnu')); add('Erreur', r.error && cut(r.error, 300));
    if (r.job) {
      const S = r.job.fin || r.job.stock; add('Pièce', [S.x1 - S.x0, S.y1 - S.y0, S.t].map(v => Math.round(v * 100) / 100).join(' × ') + ' mm');
      const no = r.job.ops.map((q, i) => q.unsupported ? (i + 1) + '. ' + q.name + (q.missing ? ' (' + q.missing + ')' : '') : '').filter(Boolean); add('Non simulé', cut(no.join(', '), 500));
      const T = [...new Set(r.job.ops.map(q => q.tool).filter(Boolean))].map(t => t + (r.tools && r.tools[t] > 0 ? ' = Ø' + r.tools[t] : ' = ?')); add('Outils', cut(T.join(', '), 300));
      const C = ((r.build && r.build.checks) || []).filter(c => c.lvl === 'erreur').slice(0, 5).map(c => '- ' + (c.op >= 0 ? (c.op + 1) + '. ' : '') + cut(c.msg, 160)); if (C.length) L.push('', '**Erreurs affichées :**', ...C);
    }
    const lines = r.raw && r.file ? new TextDecoder('windows-1252').decode(r.raw).split(/\r\n|\r|\n/) : [], code = o && lines.length ? cut(lines.slice(o.line - 1, Math.min(o.end, o.line + 39)).join('\n'), 1200) : '';
    const head = L.join('\n'), zip = r.raw && r.file ? await pack(r.raw) : '';
    const file = zip ? '\n\n**Fichier ' + r.name + '** (' + r.raw.length + ' octets, compressé pour VisuCNC)\n' + fence(zip, 'visucnc') : r.raw && !r.file ? '\n\nFichier non joint, au choix de l\'utilisateur.' : '';
    const url = b => REPO + '?' + new URLSearchParams({ title, body: b }), snip = code ? '\n\n**Code de l\'étape :**\n' + fence(code) : '';
    for (const b of [head + snip + file, head + file]) if (url(b).length <= MAX) return { title, body: b, url: url(b), paste: false };
    const b = head + snip + file; if (b.length > 64000) { const s = head + snip + '\n\nFichier trop gros pour être joint automatiquement : le glisser ici, renommé en .txt ou .zip.'; return { title, body: s, url: url(s.length < 4000 ? s : head), paste: false, big: true }; }
    return { title, body: b, url: url('Coller ici le signalement avec Ctrl+V, puis valider.'), paste: true };
  };
  CNC.reportURL = u => typeof u === 'string' && u.startsWith(REPO + '?') && u.length < 9000;
})(typeof globalThis !== 'undefined' ? globalThis : window);
