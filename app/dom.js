/* VisuCNC — petits outils d'affichage partagés par l'interface. */
(function () {
  'use strict';
  const fill = (e, attrs) => {
    for (const k in attrs) {
      if (k === 'text') e.textContent = attrs[k];
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), attrs[k]);
      else e.setAttribute(k, attrs[k]);
    }
    return e;
  };
  CNC.dom = {
    $: id => document.getElementById(id),
    /* Élément HTML : attributs, « text », « onclick »… puis enfants (null ignoré). */
    el(tag, attrs, ...children) {
      const e = fill(document.createElement(tag), attrs);
      e.append(...children.filter(c => c !== null && c !== undefined));
      return e;
    },
    svg: (tag, attrs) => fill(document.createElementNS('http://www.w3.org/2000/svg', tag), attrs),
    /* Durée lisible : 12,5 s ou 3 min 05. */
    time: s =>
      s < 59.95
        ? CNC.fr(Math.round(s * 10) / 10) + ' s'
        : Math.floor(Math.round(s) / 60) + ' min ' + String(Math.round(s) % 60).padStart(2, '0')
  };
})();
