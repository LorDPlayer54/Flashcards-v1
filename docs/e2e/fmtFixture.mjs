// Cartes fictives mises en forme (gras, italique, souligné, listes sur deux niveaux, trou « ___ »), écrites en CSV UTF-8.
import { mkdirSync, writeFileSync } from 'node:fs';
const rows = [
  ['ID', 'Matière', 'Sous-catégorie', 'Notion', 'Type', 'Difficulté', 'Question', 'Réponse', 'Explication', 'Astuce / Piège'],
  [
    'FMT-001', 'Droit administratif (fictif)', 'Administration territoriale', 'Préfet', 'Connaissance', 'Facile',
    'Qui représente l’État dans le département ?\nA) Le maire\nB) Le préfet\nC) Le président du conseil départemental\nD) Le sous-préfet',
    'B) Le préfet',
    '**Règle :** le préfet représente l’État dans le département.\n\n**Pourquoi :** il est nommé par décret en conseil des ministres et dirige les services de l’État.\n\n**Pourquoi pas les autres :**\n\n**A) Le maire**\nIl représente la commune, pas l’État.\n\n**C) Le président du conseil départemental**\nIl dirige une collectivité élue, distincte de l’État.\n\n**D) Le sous-préfet**\nIl seconde le préfet dans l’arrondissement.',
    'Retenir : *préfet* signifie « placé à la tête ».',
  ],
  [
    'FMT-002', 'Calcul (fictif)', 'Pourcentages', 'Hausses successives', 'Méthode', 'Moyen',
    'Un prix augmente de 10 %, puis de 20 %. De combien a-t-il augmenté au total ?',
    'De 32 %.',
    '**Procédure :**\n1. Traduire chaque hausse en coefficient multiplicateur :\n  - hausse de 10 % : ×1,10 ;\n  - hausse de 20 % : ×1,20.\n2. Multiplier les coefficients : 1,10 × 1,20 = 1,32.\n3. Lire la hausse totale : 1,32 − 1 = 0,32, soit ++32 %++.\n\n**Vérification :** sur 100 €, on obtient 110 €, puis 132 €.',
    'Piège : les pourcentages *ne s’additionnent pas* (10 + 20 ≠ 32).',
  ],
  [
    'FMT-003', 'Anglais (fictif)', 'Grammaire', 'Present simple', 'Application', 'Facile',
    'Choose the correct option.\nShe ___ to school every day.\nA) go\nB) goes\nC) going\nD) gone',
    'B) goes',
    '**Règle :** au présent simple, la 3e personne du singulier prend un **-s**.\n\n**Phrase complète :** *She goes to school every day.*\n\n**Pourquoi pas les autres :**\n- **A) go** : forme sans -s, pour I, you, we, they.\n- **C) going** : forme en -ing, sans auxiliaire.\n- **D) gone** : participe passé.',
    'Repère : *he, she, it* → ++-s++ au présent simple.',
  ],
];
export function writeFormattedCsv(path = '/tmp/fmt/mise_en_forme_fictif.csv') {
  mkdirSync(path.replace(/\/[^/]+$/, ''), { recursive: true });
  const q = (v) => `"${v.replace(/"/g, '""')}"`;
  writeFileSync(path, '﻿' + rows.map((r) => r.map(q).join(',')).join('\r\n') + '\r\n');
  return path;
}
