/* Machines fournies avec VisuCNC : numéro d'outil -> diamètre en mm. L'utilisateur peut tout modifier dans « Outils ». */
(function (root) {
  'use strict';
  const CNC = root.CNC;
  CNC.machines = {
    Raboud: { 1: 4.5, 2: 3, 1001: 35, 1002: 8, 1003: 2, 1004: 25, 1007: 15, 1009: 10, 1010: 5, 4100: 250 }
  };
  CNC.machineNews = { 'Raboud+4100': ['Raboud', 4100] }; // outils ajoutés après coup aux machines déjà enregistrées
  CNC.defaultMachine = 'Raboud';
  CNC.defaultFormat = 'woodwop';
  /* Ajoute une seule fois les machines fournies aux réglages déjà enregistrés, sans écraser ce que l'utilisateur a saisi. */
  CNC.seedMachines = function (mem) {
    mem.profiles = mem.profiles || {};
    mem.params = mem.params || {};
    mem.seeded = mem.seeded || [];
    for (const n in CNC.machines) {
      if (mem.seeded.includes(n)) continue;
      const had = Object.hasOwn(mem.profiles, n),
        old = mem.profiles['Ma CNC'];
      mem.profiles[n] = { ...CNC.machines[n], ...(had ? mem.profiles[n] : {}) };
      mem.params[n] = mem.params[n] || {};
      mem.seeded.push(n);
      if (n !== CNC.defaultMachine) continue;
      if (old) {
        // reprend les outils déjà saisis qui ne sont pas dans la table fournie
        for (const t in old) if (!(t in mem.profiles[n])) mem.profiles[n][t] = old[t];
        for (const t in mem.params['Ma CNC'] || {})
          if (!(t in mem.params[n])) mem.params[n][t] = { ...mem.params['Ma CNC'][t] };
        if (!Object.keys(old).length) {
          delete mem.profiles['Ma CNC'];
          delete mem.params['Ma CNC'];
        }
      }
      mem.prof = n;
    }
    for (const k in CNC.machineNews) {
      const [n, t] = CNC.machineNews[k];
      if (mem.seeded.includes(k)) continue;
      mem.seeded.push(k);
      if (mem.profiles[n] && mem.profiles[n][t] === undefined) mem.profiles[n][t] = CNC.machines[n][t];
    }
    if (!Object.hasOwn(mem.profiles, mem.prof)) mem.prof = Object.keys(mem.profiles)[0];
    return mem;
  };
  /* Format choisi dans la liste, sauf si le fichier est clairement d'un autre type. */
  CNC.pickFormat = function (text, name, id) {
    const auto = CNC.detect(text, name),
      sel = id ? CNC.connectors.find(c => c.id === id) : null;
    if (!sel) return auto;
    const a = auto ? auto.detect(text, name) : 0,
      s = sel.detect(text, name);
    return auto && auto !== sel && (a === 1 || (a > s && s < 0.5)) ? auto : sel;
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
