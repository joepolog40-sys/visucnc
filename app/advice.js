/* VisuCNC — explication de chaque contrôle : pourquoi c'est important, et quoi faire. */
(function (root) {
  'use strict';
  const CNC = root.CNC;
  const L = [
    [
      /^Passage SUPPOSÉ/,
      "Le programme appelle un sous-programme de la CNC pour couper le tour. Son contenu n'est pas dans ce fichier, donc une collision pendant cette étape ne serait pas vue.",
      "Récupérer le fichier dans le dossier ML4 du PC de la CNC et l'ajouter dans « Outils »."
    ],
    [
      /inconnu, /,
      "Le diamètre décide de la largeur enlevée, des angles et des collisions. Tant qu'il est supposé, ces contrôles ne sont pas sûrs.",
      "Lire le diamètre dans la base d'outils de la CNC et le saisir dans « Outils »."
    ],
    [
      /^Le programme ne donne pas d'outil/,
      "woodWOP choisit lui-même une fraise au lancement. Une fraise trop grosse n'entre pas dans les angles ; une petite demande plus de passages.",
      "Ouvrir la poche dans woodWOP et vérifier la fraise choisie. Mieux : fixer l'outil dans PointLine."
    ],
    [
      /angle.*plus petit que|^Rayon intérieur/,
      "Une fraise laisse toujours un rayon au moins égal au sien. Trop grosse, elle laisse de la matière dans l'angle ou entame la pièce.",
      'Prendre une fraise plus petite, ou agrandir le rayon dans le dessin.'
    ],
    [
      /^Segment de .* plus court/,
      "Le bois est bien enlevé, mais la CNC peut refuser la correction de rayon et s'arrêter avec un message d'erreur.",
      "Vérifier le diamètre réel de l'outil. S'il est trop gros, prolonger le contour hors du panneau dans PointLine."
    ],
    [
      /Rayon d'angle/,
      "L'angle sera plus rond que prévu : la pièce qui doit s'y loger peut ne pas entrer.",
      "Prendre une fraise plus petite, ou prévoir de reprendre l'angle à la main."
    ],
    [/trop grosse pour cette poche/, 'La fraise est plus large que la poche.', 'Choisir une fraise plus petite.'],
    [
      /^Longueur utile/,
      "Si l'usinage est plus profond que la partie coupante, le porte-outil tape le panneau.",
      'Saisir la longueur utile de chaque outil dans « Outils ».'
    ],
    [
      /^COLLISION du porte-outil/,
      "L'outil est trop court : son porte-outil toucherait le panneau.",
      'Ne pas lancer. Prendre un outil plus long ou réduire la profondeur.'
    ],
    [
      /porte-outil passe à/,
      'La marge entre le porte-outil et le panneau est très faible.',
      "Mesurer la longueur réelle de l'outil avant de lancer."
    ],
    [
      /sous le panneau|au-delà du panneau/,
      "L'outil sort par-dessous. S'il passe au-dessus d'une ventouse ou d'un support, il l'abîme.",
      'Afficher « Zones sans ventouse » et placer les ventouses hors du rouge.'
    ],
    [
      /^Croise|^Rejoint/,
      "Deux usinages se rencontrent dans le bois. C'est voulu pour certaines ferrures, sinon la mèche dévie ou l'assemblage perd sa tenue.",
      "Vérifier sur le dessin si c'est voulu. Sinon, déplacer un des deux ou réduire sa profondeur."
    ],
    [
      /^Seulement|^Il ne reste que/,
      "Une paroi aussi fine peut éclater à l'usinage ou au montage.",
      "Réduire la profondeur, le diamètre ou déplacer l'usinage."
    ],
    [
      /hors du panneau|ne touche pas le panneau/,
      'La position ne correspond pas à la pièce : erreur de cote ou de point zéro.',
      'Vérifier les cotes X et Y et le repère de cette étape.'
    ],
    [
      /à cheval sur|^À cheval|^Chevauche/,
      "La mèche ne coupe que d'un côté : elle dévie et le bord éclate.",
      "Changer l'ordre des étapes ou décaler le trou."
    ],
    [
      /^Perçage en double/,
      "Le même trou est percé deux fois : perte de temps, et souvent signe d'une erreur d'export.",
      'Supprimer un des deux dans PointLine.'
    ],
    [
      /avant le calibrage/,
      'Le brut est encore plus grand que la pièce finie : après la coupe, le trou sera moins profond.',
      'Placer le calibrage avant les perçages de chant.'
    ],
    [
      /aucun usinage ne calibre/,
      'La pièce garderait les dimensions du brut.',
      'Vérifier que la mise au format est bien exportée.'
    ],
    [
      /^Le programme demande Ø/,
      "Le programme et la table d'outils ne disent pas la même chose : l'un des deux est faux.",
      "Contrôler l'outil monté sur la CNC, puis corriger la table ou le programme."
    ],
    [
      /^L'outil .* sert de/,
      "Un même numéro sert à deux usages différents. C'est souvent une erreur de numéro.",
      "Vérifier le numéro d'outil dans PointLine."
    ],
    [
      /^Composant .*autre fichier/,
      "Cet usinage sera fait par la CNC, mais il n'est pas visible ici : ses collisions ne sont pas contrôlées.",
      "Récupérer le fichier dans le dossier ML4 et l'ajouter dans « Outils »."
    ],
    [
      /^Rainure Clamex/,
      'La forme vient des cotes Lamello, pas du vrai sous-programme de la CNC.',
      "Comparer la hauteur et la position avec woodWOP avant d'usiner."
    ],
    [
      /^HOMAG a changé/,
      "Avec une autre version du sous-programme, le Clamex peut être fraisé au mauvais endroit sans message d'erreur.",
      'Ouvrir le programme dans woodWOP et contrôler la position des 2 premiers Clamex.'
    ],
    [
      /^Retourner la pièce/,
      "La suite s'usine sur l'autre face. Retournée dans l'autre sens, la pièce serait perdue.",
      'Repérer le bord avant : il doit rester devant, contre la même butée.'
    ],
    [
      /Rainure arrêtée/,
      'Une lame ronde doit dépasser le bout de la rainure pour atteindre toute la profondeur.',
      'Si la fin de la rainure est visible, la finir à la fraise.'
    ],
    [
      /^Sciage incliné : l'angle/,
      "Selon la machine, la lame peut pencher de l'autre côté ou se coucher : la tête toucherait la pièce.",
      'Regarder la lame en 3D dans woodWOP, puis faire un essai sur une chute avant la vraie pièce.'
    ],
    [
      /^Entre deux coupes inclinées/,
      "Le bois entre les deux traits reste en place mais ne tient presque plus. S'il casse, il peut être projeté par la lame.",
      'Garder une bande plus épaisse au fond (coupe moins profonde ou lame plus fine), ou retirer les coins machine arrêtée.'
    ],
    [
      /^La lame plonge/,
      'Une lame ronde qui descend dans le bois peut se coincer et rejeter la pièce.',
      "Éloigner le départ et l'arrivée de la pièce."
    ],
    [
      /^Vitesse de coupe|^Avance de/,
      "Trop vite, l'outil chauffe, brûle le bois ou casse.",
      "Comparer avec les limites gravées sur l'outil ou données par le fabricant."
    ],
    [
      /déplacement rapide G0 dans/,
      'La machine se déplacerait à pleine vitesse dans le bois.',
      'Ne pas lancer. Corriger la hauteur de dégagement.'
    ],
    [
      /non simulé|non reproduit|non lu|illisible/,
      "Cette partie n'est pas visible ici : elle n'est donc pas contrôlée.",
      'Vérifier cette étape dans woodWOP.'
    ],
    [
      /^Il manque un trou/,
      'Le trou est dans le dessin mais pas dans ce programme : la CNC ne le percera pas.',
      "Vérifier l'export du perçage dans PointLine, ou s'il est prévu dans un autre programme ou à la main."
    ],
    [
      /^Il manque une/,
      'Cette matière reste en place si la pièce est faite avec ce programme seul.',
      "Vérifier l'export de cet usinage dans PointLine, ou s'il est prévu dans un autre programme ou à la main."
    ],
    [
      /^En trop/,
      'Le programme enlève quelque chose que le dessin ne montre pas : la pièce peut être perdue.',
      "Ne pas lancer avant d'avoir comparé les versions du dessin et du programme."
    ],
    [
      /^Diamètre différent|^Profondeur différente/,
      "La ferrure ou le tourillon n'ira pas, ou le trou percera de l'autre côté.",
      "Vérifier quelle version est la bonne, puis refaire l'export."
    ],
    [
      /^Dimensions/,
      'Le dessin et le programme ne décrivent pas la même pièce, ou pas la même version.',
      'Ouvrir le STEP qui correspond à ce programme.'
    ]
  ];
  CNC.advice = m => {
    const r = L.find(x => x[0].test(m));
    return r ? { why: r[1], fix: r[2] } : null;
  };
})(typeof globalThis !== 'undefined' ? globalThis : window);
