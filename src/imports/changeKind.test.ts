// v1.3 (lot B) : classement automatique des cartes modifiées. Corpus de calibrage : cartes réalistes (économie, droit
// public, institutions, histoire, anglais, calcul) et modifications typiques, avec le classement attendu.
// `limite: true` : cas connu où le classement automatique diffère de ce qu'un lecteur choisirait ; il est présenté à Al.
import { describe, expect, it } from 'vitest';
import type { McqOption } from '../domain/types';
import { analyseChange, classifyChange, compareText, tokens, type ChangeKind, type MemoryContent } from './changeKind';

const open = (question: string, reponse: string): MemoryContent => ({ formatQuestion: 'open', question, reponse });
const mcq = (question: string, texts: string[], correct: number): MemoryContent => {
  const options: McqOption[] = texts.map((text, i) => ({ id: 'ABCDE'[i]!, text }));
  return { formatQuestion: 'mcq', question, options, correctOptionId: options[correct]!.id, reponse: `${options[correct]!.id}) ${options[correct]!.text}` };
};

interface Case {
  cas: string;
  avant: MemoryContent;
  apres: MemoryContent;
  attendu: ChangeKind;
  limite?: true;
}

const BCE = 'Quel est l’objectif principal de la Banque centrale européenne ?';
const BCE_R = 'La stabilité des prix, avec une inflation proche de 2 % à moyen terme.';
const MONNAIE = 'Citez les trois fonctions de la monnaie.';
const MONNAIE_R = 'Unité de compte, intermédiaire des échanges, réserve de valeur.';

export const CORPUS: Case[] = [
  // ---------- Changements légers : la progression est conservée ----------
  { cas: 'Faute de frappe dans la question', avant: open('Quel est l’objectif principla de la Banque centrale européenne ?', BCE_R), apres: open(BCE, BCE_R), attendu: 'light' },
  { cas: 'Ponctuation et majuscule', avant: open('quelle est la capitale du Canada', 'Ottawa'), apres: open('Quelle est la capitale du Canada ?', 'Ottawa.'), attendu: 'none' },
  { cas: 'Accents ajoutés', avant: open('Definissez l’elasticite-prix de la demande.', 'Variation relative de la quantite demandee rapportee a la variation relative du prix.'), apres: open('Définissez l’élasticité-prix de la demande.', 'Variation relative de la quantité demandée rapportée à la variation relative du prix.'), attendu: 'none' },
  { cas: 'Verbe remplacé (Citez → Donnez)', avant: open(MONNAIE, MONNAIE_R), apres: open('Donnez les trois fonctions de la monnaie.', MONNAIE_R), attendu: 'light' },
  { cas: 'Faute de frappe dans la réponse', avant: open(MONNAIE, 'Unité de compte, intermédiaire des échanges, réserve de valuer.'), apres: open(MONNAIE, MONNAIE_R), attendu: 'light' },
  { cas: 'Mot remplacé dans une réponse longue, même sens', avant: open('Quel est le rôle d’une banque centrale ?', 'Elle fixe les taux directeurs et pilote la liquidité bancaire.'), apres: open('Quel est le rôle d’une banque centrale ?', 'Elle fixe les taux directeurs et gère la liquidité bancaire.'), attendu: 'reworded', limite: true },
  { cas: 'Réponse : mêmes mots dans un autre ordre', avant: open(MONNAIE, MONNAIE_R), apres: open(MONNAIE, 'Réserve de valeur, unité de compte et intermédiaire des échanges.'), attendu: 'light' },
  { cas: 'Réponse : « C’est » ajouté', avant: open('Qui nomme le Premier ministre ?', 'Le président de la République.'), apres: open('Qui nomme le Premier ministre ?', 'C’est le président de la République.'), attendu: 'light' },
  { cas: 'Guillemets anglais', avant: open('What is the past tense of "go"?', 'Went'), apres: open('What is the past tense of “go”?', 'went'), attendu: 'none' },
  { cas: 'QCM : propositions dans un autre ordre', avant: mcq('Quelle institution contrôle la constitutionnalité des lois ?', ['Le Conseil d’État', 'Le Conseil constitutionnel', 'La Cour de cassation', 'Le Sénat'], 1), apres: mcq('Quelle institution contrôle la constitutionnalité des lois ?', ['Le Conseil constitutionnel', 'Le Sénat', 'Le Conseil d’État', 'La Cour de cassation'], 0), attendu: 'none' },
  { cas: 'QCM : faute corrigée dans une mauvaise proposition', avant: mcq('Quelle institution contrôle la constitutionnalité des lois ?', ['Le Conseil d’Etat', 'Le Conseil constitutionnel', 'La Cour de casation', 'Le Sénat'], 1), apres: mcq('Quelle institution contrôle la constitutionnalité des lois ?', ['Le Conseil d’État', 'Le Conseil constitutionnel', 'La Cour de cassation', 'Le Sénat'], 1), attendu: 'light' },
  { cas: 'Mot ajouté (« principal ») avec la même réponse', avant: open('Quel est le rôle de la Cour des comptes ?', 'Contrôler l’emploi de l’argent public.'), apres: open('Quel est le rôle principal de la Cour des comptes ?', 'Contrôler l’emploi de l’argent public.'), attendu: 'light' },

  // ---------- Reformulations : niveau conservé, vérification le lendemain ----------
  { cas: 'Question reformulée, même réponse', avant: open('Définissez l’inflation.', 'Hausse générale et durable du niveau des prix.'), apres: open('Qu’appelle-t-on inflation ?', 'Hausse générale et durable du niveau des prix.'), attendu: 'reworded' },
  { cas: 'Question raccourcie', avant: open('Quels sont les critères de convergence fixés par le traité de Maastricht ?', 'Inflation, déficit et dette publics, taux d’intérêt à long terme, stabilité du change.'), apres: open('Énumérez les critères de convergence de Maastricht.', 'Inflation, déficit et dette publics, taux d’intérêt à long terme, stabilité du change.'), attendu: 'reworded' },
  { cas: 'Mots de la question dans un autre ordre', avant: open('Quand a été signé le traité de Rome ?', '1957'), apres: open('Quand le traité de Rome a-t-il été signé ?', '1957'), attendu: 'reworded' },
  { cas: 'Forme passive', avant: open('Qui nomme le Premier ministre ?', 'Le président de la République.'), apres: open('Par qui le Premier ministre est-il nommé ?', 'Le président de la République.'), attendu: 'reworded' },
  { cas: 'Réponse complétée', avant: open('En quelle année a eu lieu la prise de la Bastille ?', '1789'), apres: open('En quelle année a eu lieu la prise de la Bastille ?', 'En 1789, le 14 juillet.'), attendu: 'reworded' },
  { cas: 'Réponse complétée, question précisée', avant: open('Quel est l’objectif de la BCE ?', 'La stabilité des prix.'), apres: open('Quel est l’objectif principal de la BCE ?', 'La stabilité des prix, avec une inflation proche de 2 %.'), attendu: 'reworded' },
  { cas: 'Réponse corrigée (année)', avant: open('En quelle année a été adoptée la Constitution de la Ve République ?', '1957'), apres: open('En quelle année a été adoptée la Constitution de la Ve République ?', '1958'), attendu: 'reworded' },
  { cas: 'Réponse corrigée (oui → non)', avant: open('Une loi pénale plus sévère peut-elle être rétroactive ?', 'Oui, si le législateur le prévoit.'), apres: open('Une loi pénale plus sévère peut-elle être rétroactive ?', 'Non, jamais.'), attendu: 'reworded' },
  { cas: 'Réponse réécrite, même question', avant: open('Quel est le rôle du Conseil d’État ?', 'Conseiller du Gouvernement et juge administratif suprême.'), apres: open('Quel est le rôle du Conseil d’État ?', 'Il donne des avis sur les projets de loi et juge en dernier ressort les litiges administratifs.'), attendu: 'reworded' },
  { cas: 'QCM : bonne réponse corrigée', avant: mcq('Qui peut saisir le Conseil constitutionnel avant la promulgation d’une loi ?', ['Tout citoyen', '60 députés ou 60 sénateurs', 'Le Conseil d’État', 'Le préfet'], 0), apres: mcq('Qui peut saisir le Conseil constitutionnel avant la promulgation d’une loi ?', ['Tout citoyen', '60 députés ou 60 sénateurs', 'Le Conseil d’État', 'Le préfet'], 1), attendu: 'reworded' },
  { cas: 'Question ouverte devenue QCM', avant: open('Quelle est la capitale de l’Australie ?', 'Canberra'), apres: mcq('Quelle est la capitale de l’Australie ?', ['Sydney', 'Canberra', 'Melbourne', 'Perth'], 1), attendu: 'reworded' },
  { cas: 'QCM : une mauvaise proposition remplacée', avant: mcq('Quel impôt est le premier en recettes pour l’État ?', ['La TVA', 'L’impôt sur le revenu', 'L’impôt sur les sociétés', 'La taxe foncière'], 0), apres: mcq('Quel impôt est le premier en recettes pour l’État ?', ['La TVA', 'L’impôt sur le revenu', 'L’impôt sur les sociétés', 'Les droits de succession'], 0), attendu: 'reworded' },
  { cas: 'Sigle développé, réponse longue inchangée', avant: open('Qu’est-ce que le PIB ?', 'La somme des valeurs ajoutées produites sur le territoire national pendant une année.'), apres: open('Qu’est-ce que le produit intérieur brut ?', 'La somme des valeurs ajoutées produites sur le territoire national pendant une année.'), attendu: 'reworded' },
  { cas: 'Citez deux → Citez trois, réponse complétée', avant: open('Citez deux fonctions de la monnaie.', 'Unité de compte, intermédiaire des échanges.'), apres: open(MONNAIE, MONNAIE_R), attendu: 'reworded' },
  { cas: 'Anglais : phrase à traduire légèrement changée', avant: open('Translate: "I have been living here for ten years."', 'J’habite ici depuis dix ans.'), apres: open('Translate into French: "I have lived here for ten years."', 'J’habite ici depuis dix ans.'), attendu: 'reworded' },

  // ---------- Questions différentes : la carte repart comme nouvelle ----------
  { cas: 'Pays remplacé, autre réponse', avant: open('Quelle est la capitale de la Belgique ?', 'Bruxelles'), apres: open('Quelle est la capitale de la Suisse ?', 'Berne'), attendu: 'different' },
  { cas: 'Notion contraire (inflation → déflation)', avant: open('Définissez l’inflation.', 'Hausse générale et durable du niveau des prix.'), apres: open('Définissez la déflation.', 'Baisse générale et durable du niveau des prix.'), attendu: 'different' },
  { cas: 'Chômage frictionnel → structurel', avant: open('Définissez le chômage frictionnel.', 'Chômage lié au temps de recherche d’un emploi.'), apres: open('Définissez le chômage structurel.', 'Chômage lié à une inadéquation durable entre offre et demande de travail.'), attendu: 'different' },
  { cas: 'Calcul : nombre remplacé', avant: open('Combien font 7 × 8 ?', '56'), apres: open('Combien font 7 × 9 ?', '63'), attendu: 'different' },
  { cas: 'Même réponse courte, autre question', avant: open('En quelle année a eu lieu la prise de la Bastille ?', '1789'), apres: open('En quelle année ont été réunis les états généraux ?', '1789'), attendu: 'different' },
  { cas: 'Article de la Constitution', avant: open('Quel article de la Constitution permet le recours au référendum législatif ?', 'L’article 11.'), apres: open('Quel article de la Constitution organise la révision de la Constitution ?', 'L’article 89.'), attendu: 'different' },
  { cas: 'Question entièrement nouvelle', avant: open(BCE, BCE_R), apres: open('Qui préside la Commission européenne ?', 'Ursula von der Leyen.'), attendu: 'different' },
  { cas: 'QCM : énoncé générique, autres propositions', avant: mcq('Choisissez la bonne forme.', ['She go to school', 'She goes to school', 'She going to school', 'She gone to school'], 1), apres: mcq('Choisissez la bonne forme.', ['I have seen him yesterday', 'I saw him yesterday', 'I see him yesterday', 'I seen him yesterday'], 1), attendu: 'different' },
  { cas: 'Anglais : autre verbe', avant: open('What is the past tense of "go"?', 'went'), apres: open('What is the past tense of "see"?', 'saw'), attendu: 'different' },
  { cas: 'Droit : autre juridiction', avant: open('Quelle est la juridiction suprême de l’ordre judiciaire ?', 'La Cour de cassation.'), apres: open('Quelle est la juridiction suprême de l’ordre administratif ?', 'Le Conseil d’État.'), attendu: 'different' },
  { cas: 'Taux normal → taux réduit, réponse changée', avant: open('Quel est le taux normal de TVA en France ?', '20 %'), apres: open('Quel est le taux réduit de TVA en France ?', '5,5 %'), attendu: 'different' },
  { cas: 'Mot ajouté qui inverse la question', avant: open('Quel acte est soumis au contrôle du Conseil constitutionnel ?', 'Les lois organiques.'), apres: open('Quel acte n’est pas soumis au contrôle du Conseil constitutionnel ?', 'Les lois référendaires.'), attendu: 'different' },

  // ---------- Limites connues ----------
  { cas: 'Synonymes dans la question et la réponse', avant: open('Quel est l’objectif de la BCE ?', 'La BCE vise la stabilité des prix.'), apres: open('Que recherche avant tout la BCE ?', 'L’objectif de la BCE est la stabilité des prix.'), attendu: 'different', limite: true },
  { cas: 'Un mot clé remplacé, même réponse', avant: open('Quel est le taux normal de TVA en France ?', '20 %'), apres: open('Quel est le taux réduit de TVA en France ?', '20 %'), attendu: 'light', limite: true },
];

describe('classement des cartes modifiées : corpus de calibrage', () => {
  for (const c of CORPUS)
    it(`${c.cas} → ${c.attendu}${c.limite ? ' (limite connue)' : ''}`, () => {
      expect(classifyChange(c.avant, c.apres)).toBe(c.attendu);
    });

  it('répartition du corpus', () => {
    const by = (k: ChangeKind) => CORPUS.filter((c) => c.attendu === k).length;
    expect(CORPUS.length).toBeGreaterThanOrEqual(40);
    expect(by('none') + by('light')).toBeGreaterThanOrEqual(10);
    expect(by('reworded')).toBeGreaterThanOrEqual(12);
    expect(by('different')).toBeGreaterThanOrEqual(10);
  });
});

describe('mesures', () => {
  it('faute de frappe : une opération sur un mot d’au moins 4 lettres ; jamais un nombre ni une négation', () => {
    expect(compareText('principla', 'principal').delta).toBe('minor');
    expect(compareText('hausse des prix', 'baisse des prix').delta).not.toBe('minor');
    expect(compareText('en 1788', 'en 1789').delta).not.toBe('minor');
    expect(compareText('il est soumis au contrôle', 'il n est pas soumis au contrôle').delta).not.toBe('minor');
  });
  it('recouvrement des mots porteurs de sens, pluriels ramenés au singulier', () => {
    const c = compareText('Les critères de convergence', 'Le critère de convergence fixé');
    expect(c.overlap).toBeCloseTo(2 / 3);
  });
  it('analyse détaillée disponible pour l’affichage des exemples', () => {
    const a = analyseChange(open('Définissez l’inflation.', 'Hausse des prix.'), open('Qu’appelle-t-on inflation ?', 'Hausse des prix.'));
    expect(a).toMatchObject({ kind: 'reworded', question: { delta: 'reworded' }, answer: { delta: 'same' }, formatChanged: false });
  });
});

// Correction demandée à la validation du lot B : la normalisation ne doit plus effacer les symboles qui portent le sens.
describe('symboles significatifs', () => {
  it('signes, opérateurs, séparateurs décimaux, pour cent et devises sont conservés', () => {
    expect(tokens('−5')).toEqual(['-5']);
    expect(tokens('x = -5')).toEqual(['x', '=', '-5']);
    expect(tokens('8 × 7')).toEqual(['8', '×', '7']);
    expect(tokens('8 + 7')).toEqual(['8', '+', '7']);
    expect(tokens('1,5')).toEqual(['1.5']);
    expect(tokens('+5 %')).toEqual(['+5', '%']);
    expect(tokens('20 €')).toEqual(['20', '€']);
    expect(tokens('x ≥ 3')).toEqual(['x', '≥', '3']);
  });

  it('mêmes symboles écrits autrement : aucune modification', () => {
    const same: [string, string][] = [
      ['-5', '−5'],
      ['1,5', '1.5'],
      ['8 × 7', '8 x 7'],
      ['8 × 7', '8*7'],
      ['8 × 7', '\\( 8 \\times 7 \\)'],
      ['x²', 'x^2'],
      ['10⁻³', '10^-3'],
      ['1/2', '\\frac{1}{2}'],
      ['x ≥ 3', 'x >= 3'],
      ['5 %', '5%'],
      ['1789-1799', '1789–1799'],
    ];
    for (const [a, b] of same) expect(compareText(a, b).delta, `${a} / ${b}`).toBe('same');
  });

  it('le texte ordinaire reste comparé comme avant (traits d’union, tirets, parenthèses hors formule)', () => {
    expect(tokens('Qu’appelle-t-on l’élasticité-prix ?')).toEqual(['qu', 'appelle', 't', 'on', 'l', 'elasticite', 'prix']);
    expect(compareText('Paris - Londres', 'Paris – Londres').delta).toBe('same');
    expect(compareText('La prise de la Bastille – 1789', 'La prise de la Bastille, 1789').delta).toBe('same');
    expect(compareText('Le juge administratif (voir art. 11)', 'Le juge administratif, voir art. 11').delta).toBe('same');
    expect(compareText('km/h et/ou', 'km h et ou').delta).toBe('same');
  });

  it('un symbole changé n’est jamais une faute de frappe ni un simple mot remplacé', () => {
    const changed: [string, string][] = [
      ['Quelle est la valeur de 5 ?', 'Quelle est la valeur de −5 ?'],
      ['Combien font 8 × 7 ?', 'Combien font 8 + 7 ?'],
      ['Combien font 8 - 7 ?', 'Combien font 8 + 7 ?'],
      ['Le taux est de 1,5 point.', 'Le taux est de 15 point.'],
      ['Calculez (2 + 3) × 4.', 'Calculez 2 + 3 × 4.'],
      ['La variation est de +5 % sur un an.', 'La variation est de −5 % sur un an.'],
      ['Le prix est de 20 € par unité.', 'Le prix est de 20 $ par unité.'],
      ['Résoudre x < 3 dans R.', 'Résoudre x > 3 dans R.'],
      ['Which statement is true about inflation?', 'Which statement is not true about inflation?'],
    ];
    for (const [a, b] of changed) {
      const d = compareText(a, b).delta;
      expect(['same', 'minor', 'swap'], `${a} / ${b} : ${d}`).not.toContain(d);
    }
  });

  it('cartes : symbole changé dans la question ou dans la réponse', () => {
    // Exemples cités à la validation du lot B
    expect(classifyChange(open('Quelle est la solution de x + 5 = 0 ?', '−5'), open('Quelle est la solution de x + 5 = 0 ?', '5'))).toBe('reworded');
    expect(classifyChange(open('Quel produit vaut 56 ?', '8 × 7'), open('Quel produit vaut 56 ?', '8 + 7'))).toBe('reworded');
    // Question changée par son opérateur, réponse inchangée : vérification le lendemain, plus de changement léger
    expect(classifyChange(open('Combien font 2 + 2 ?', '4'), open('Combien font 2 × 2 ?', '4'))).toBe('reworded');
    // Question et réponse changées : autre question
    expect(classifyChange(open('Combien font 8 × 7 ?', '56'), open('Combien font 8 + 7 ?', '15'))).toBe('different');
    expect(classifyChange(open('Quelle est la valeur de |−5| ?', '5'), open('Quelle est la valeur de −|5| ?', '−5'))).toBe('different');
    // Même contenu, autre écriture : aucune modification
    expect(classifyChange(open('Combien font 8 × 7 ?', '56'), open('Combien font \\(8 \\times 7\\) ?', '56'))).toBe('none');
    expect(classifyChange(open('Taux de TVA réduit ?', '5,5 %'), open('Taux de TVA réduit ?', '5.5%'))).toBe('none');
    // QCM : bonne réponse déplacée vers la proposition de signe opposé (auparavant : aucune modification)
    const pib = ['−2,9 %', '2,9 %', '0 %', '−0,5 %'];
    expect(classifyChange(mcq('Variation du PIB de la France en 2009 ?', pib, 1), mcq('Variation du PIB de la France en 2009 ?', pib, 0))).toBe('reworded');
  });
});

// 12 décembre 2026 (demande d'Al) : une carte dont seule la mise en forme change reste la même carte, sans vérification.
describe('mise en forme seule', () => {
  const same: [string, MemoryContent, MemoryContent][] = [
    ['négation soulignée dans la question', open('Quel acte n’a pas été publié au Journal officiel ?', 'Le décret du 3 mai.'), open('Quel acte n’a ++pas++ été publié au Journal officiel ?', 'Le décret du 3 mai.')],
    ['résultat en gras dans la réponse', open('Combien font 15 % de 80 ?', '12.'), open('Combien font 15 % de 80 ?', '**12**.')],
    ['consigne en italique', open('Choose the correct option: She ___ to school.', 'goes'), open('*Choose the correct option:* She ___ to school.', 'goes')],
    ['gras et italique combinés', open('Qui nomme le préfet ?', 'Le président de la République.'), open('Qui ***nomme*** le préfet ?', 'Le **président** de la *République*.')],
    ['réponse mise en liste à puces', open('Citez les trois pouvoirs.', 'Législatif, exécutif, judiciaire.'), open('Citez les trois pouvoirs.', '- législatif ;\n- exécutif ;\n- judiciaire.')],
    ['réponse mise en liste numérotée', open('Citez les trois pouvoirs.', 'Législatif, exécutif, judiciaire.'), open('Citez les trois pouvoirs.', '1. Législatif ;\n2. exécutif ;\n3. judiciaire.')],
    ['QCM : énoncé souligné et option en gras', mcq('Quel est le résultat ?', ['8', '12', '15'], 1), mcq('Quel est le ++résultat++ ?', ['8', '**12**', '15'], 1)],
    ['formule mise en gras', open('Que vaut \\(x^2\\) pour x = 3 ?', '9.'), open('Que vaut **\\(x^2\\)** pour x = 3 ?', '**9**.')],
  ];
  for (const [label, before, after] of same) {
    it(`${label} : aucun changement`, () => expect(classifyChange(before, after)).toBe('none'));
  }

  it('un vrai changement reste vu, même mis en forme', () => {
    // Négation retirée en même temps que le souligné
    expect(classifyChange(open('Quel acte n’a pas été publié au Journal officiel ?', 'Le décret du 3 mai.'), open('Quel acte a ++été++ publié au Journal officiel ?', 'Le décret du 3 mai.'))).toBe('reworded');
    // Nombre de la réponse remplacé
    expect(classifyChange(open('Combien font 15 % de 80 ?', '12.'), open('Combien font 15 % de 80 ?', '**13**.'))).not.toBe('none');
    // Multiplication écrite avec un astérisque : toujours un opérateur
    expect(classifyChange(open('Calculez 3*4.', '12.'), open('Calculez 3*5.', '15.'))).not.toBe('none');
    expect(tokens('3*4')).toEqual(tokens('3 × 4'));
  });

  it('des marqueurs sans partenaire restent du texte', () => {
    // « ** » seul n'est pas une mise en forme : il compte comme avant
    expect(classifyChange(open('Que vaut a ** b ?', 'Le produit.'), open('Que vaut a ** b ?', 'Le produit.'))).toBe('none');
    expect(classifyChange(open('Que vaut a + b ?', '5.'), open('Que vaut a - b ?', '5.'))).not.toBe('none');
  });
});
