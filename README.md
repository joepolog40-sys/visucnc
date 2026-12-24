# VisuCNC

Montre en 3D ce que contient un programme CNC **après** le post-processeur.

## Installer

Dans les [Releases de `visucnc`](https://github.com/joepolog40-sys/visucnc/releases/latest), télécharger `VisuCNC-Installation-….exe` et l'ouvrir. Une seule installation suffit : les versions suivantes arrivent toutes seules.

L'installateur n'est pas signé : Windows SmartScreen affichera un avertissement au premier lancement. Le supprimer demande un certificat de signature de code (payant).

| Format | Connecteur | État |
|---|---|---|
| woodWOP `.mpr` (Homag, Weeke) | `app/connectors/woodwop.js` | Principal, à valider sur de vrais fichiers |
| G-code ISO 3 axes | `app/connectors/gcode.js` | Générique |
| Biesse `.cix` | `app/connectors/biesse.js` | Expérimental |
| SCM Maestro `.xcs` | `app/connectors/scm.js` | Expérimental |

**Limite de sécurité :** c'est un contrôle visuel. Il ne vérifie ni les ventouses, ni les butées, ni les collisions de la machine. La simulation du fabricant et l'essai prudent restent nécessaires.

## Publier une mise à jour

1. Modifier les fichiers dans le dépôt.
2. Onglet **Actions** → **Publier une version** → **Run workflow**, avec un numéro plus grand que le précédent (`1.0.1`).

Les tests tournent d'abord ; s'ils échouent, rien n'est publié. L'application installée cherche une nouvelle version au démarrage puis toutes les 4 heures, la télécharge et l'installe à la fermeture. Pour revenir en arrière, remettre l'ancien code et publier un numéro plus grand.

Le code est dans `visucnc-code`, **privé**. Le dépôt `visucnc`, **public**, ne contient que les installateurs. Ne jamais le renommer ni le rendre privé : les applications installées y lisent leurs mises à jour sans mot de passe.

Le secret `PUBLICATION_JETON` (Settings → Secrets and variables → Actions) est un jeton GitHub « fine-grained » limité à `visucnc`, avec « Contents : Read and write ». Il expire au bout d'un an au plus : en créer un nouveau et remplacer le secret avant cette date. Sans lui, rien ne se publie, mais les applications installées continuent de marcher.

Le compte GitHub contrôle ce qui s'installe sur les PC : activer la double authentification.

## Ajouter un connecteur

Créer `app/connectors/marque.js`, l'ajouter dans `app/index.html` et dans `test/test.js`.

```js
CNC.register({
  id: 'marque', nom: 'Marque', ext: ['abc'], etat: 'Expérimental',
  detect: (texte, nom) => /signature du format/.test(texte) ? 1 : 0,
  parse(texte, options) {
    const job = CNC.newJob();
    job.stock = { x0: 0, y0: 0, x1: 600, y1: 400, t: 19 };
    job.ops.push({ name: 'Perçage', macro: 'BORE', line: 3, end: 3, tool: '', kind: 'percage',
      geo: [{ k: 'hole', p: [50, 50, 19], dir: [0, 0, -1], depth: 12, dia: 8 }] });
    return job;
  }
});
```

Repère commun en mm : X longueur, Y largeur, Z = 0 sous le panneau. Géométries : `hole` (perçage dans toute direction), `slit` (disque dans le chant), `bevel` (lame inclinée), `path` (trajet de fraise, `comp` = 1 à gauche, -1 à droite), `area` (rainure ou poche, fond à `z`). Ce qu'un connecteur ne comprend pas doit être signalé avec `job.notes.push({ lvl: 'erreur', msg, op })`, jamais ignoré.

## Essayer sur son PC

Avec Node.js 22 : `npm install`, `node desktop/build/icone.js`, puis `npm start`. `npm test` lance les tests.

## Comparer au dessin (STEP)

« Comparer au dessin (STEP) » montre en rouge ce qui manque dans le programme CNC : trous, ouvertures, poches, rainures et battues. Un fichier `.stp` du même nom que le programme, dans le même dossier, est comparé automatiquement. Tout se passe sur l'ordinateur, rien n'est envoyé.

Non comparés : formes libres et rainures de chant.

## Mesurer

Bouton **Mesurer** ou touche `M`.

| Mesure | Donne |
|---|---|
| 2 points | Distance directe et écarts X, Y, Z |
| 2 plans | Distance entre faces parallèles, sinon l'angle |
| 3 points | Angle au deuxième point, côtés, et cercle passant par les trois |
| Cercle | Diamètre, rayon, circonférence, aire, profondeur et centre d'un trou ; rayon et longueur d'arc d'un arrondi |
| Surface | Aire, périmètre et encombrement d'une face plane, ouvertures déduites |
| Point | Position et bois restant à cet endroit |

`Échap` efface, puis quitte. Les cotes viennent des plans exacts du programme ; celles qui dépendent d'un diamètre d'outil supposé sont signalées. L'aire est juste à 0,3 % près, le périmètre à environ 1 mm.

## Organisation du code

| Fichier | Rôle |
|---|---|
| `app/core.js` | Connecteurs, formules, géométrie, repères |
| `app/simulation.js` | Du programme aux mouvements d'outil |
| `app/controls.js`, `app/advice.js` | Contrôles, et explication de chacun |
| `app/step.js` | Lecture et comparaison du dessin STEP |
| `app/viewer.js`, `app/shaders.js` | Vue 3D |
| `app/measure.js`, `app/region.js` | Mesures et accrochage, aire d'une face |
| `app/panels.js`, `app/ui.js`, `app/dom.js`, `app/style.css` | Interface |
| `app/machines.js` | Tables d'outils fournies |
| `desktop/` | Fenêtre Windows et mise à jour |
