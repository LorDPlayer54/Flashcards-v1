// 12 décembre 2026 (demande d'Al) : texte prêt à copier dans une IA pour qu'elle prépare des cartes
// au format CSV de l'application (Plus › Créer des cartes avec une IA).
// Le texte décrit le format réellement lu par l'import (src/imports) et la mise en forme affichée (src/domain/richFormat.ts).
// L'exemple est importé par un test avec le vrai code d'import : toute évolution du format doit mettre ce texte à jour.

const NB = ' ';

/** En-tête exact recommandé (colonnes reconnues automatiquement par l'import) */
export const AI_PROMPT_HEADER = '"ID","Matière","Thème","Leçon","Notion","Type","Difficulté","Question","Réponse","Explication","Astuce / Piège"';

/** Une ligne CSV : chaque champ entre guillemets droits, guillemet interne doublé ; retours à la ligne permis dans un champ */
const csvLine = (fields: readonly string[]) => fields.map((f) => `"${f.replace(/"/g, '""')}"`).join(',');

/** Deux cartes d'exemple, au format exact : une question ouverte et un QCM mis en forme */
export const AI_PROMPT_EXAMPLE = [
  AI_PROMPT_HEADER,
  csvLine([
    'GEO-0001',
    'Géographie',
    'Afrique de l’Ouest',
    'Côte d’Ivoire',
    'Capitales',
    'Connaissance',
    'Facile',
    `Quelle est la capitale politique de la Côte d’Ivoire${NB}?`,
    'Yamoussoukro.',
    [
      `**Règle${NB}:** Yamoussoukro est la capitale politique et administrative de la Côte d’Ivoire depuis 1983.`,
      '',
      `**À distinguer${NB}:** Abidjan, la plus grande ville du pays, en est la capitale économique.`,
    ].join('\n'),
    `Capitale politique${NB}: Yamoussoukro${NB}; capitale économique${NB}: Abidjan.`,
  ]),
  csvLine([
    'CALC-0001',
    'Calcul',
    'Pourcentages',
    '',
    'Pourcentage d’une quantité',
    'Application',
    'Facile',
    [`Combien font 15${NB}% de 80${NB}?`, 'A) 8', 'B) 12', 'C) 15', 'D) 68'].join('\n'),
    'B) 12',
    [
      `**Méthode${NB}:** prendre 10${NB}%, puis ajouter la moitié de 10${NB}%.`,
      '',
      `1. 10${NB}% de 80 = 8.`,
      `2. 5${NB}% de 80 = 4.`,
      '3. 8 + 4 = **12**.',
      '',
      `**Vérification${NB}:** 12 ÷ 80 = 0,15, soit 15${NB}%.`,
      '',
      `**Pourquoi pas les autres${NB}:**`,
      '',
      `- **A) 8**${NB}: c’est 10${NB}% de 80, pas 15${NB}%.`,
      '',
      `- **C) 15**${NB}: c’est le taux, pas le résultat.`,
      '',
      `- **D) 68**${NB}: c’est ce qui reste après avoir retiré 15${NB}%.`,
    ].join('\n'),
    `Pour 15${NB}%, calculer 10${NB}% puis ajouter la moitié.`,
  ]),
].join('\n');

export const AI_PROMPT = `Tu vas créer des flashcards pour l'application Flashcard. Je les importerai sous la forme d'un fichier CSV : respecte exactement le format ci-dessous, sinon des cartes seront refusées à l'import.

AVANT DE COMMENCER
Si la fin de ce message ne le précise pas, demande-moi :
- la matière et les sujets à couvrir ;
- le nombre de cartes et le niveau visé.
Si je joins des documents (cours, livre, notes), appuie-toi uniquement sur eux et n'invente aucun fait. Si je joins un ancien fichier de cartes à compléter ou à corriger, garde ses colonnes et les ID de ses cartes.

1. LE FICHIER
- Fichier CSV encodé en UTF-8, séparateur virgule.
- Chaque champ entre guillemets droits ("). Un guillemet droit à l'intérieur d'un champ s'écrit "" (doublé) ; préfère les guillemets « » dans le texte.
- Première ligne, exactement :
${AI_PROMPT_HEADER}
- Une carte par ligne, avec les 11 champs, même vides. Les retours à la ligne sont permis à l'intérieur d'un champ.
- Donne le fichier à télécharger, nommé d'après la matière (par exemple Calcul.csv). Si tu ne peux pas, donne tout le contenu dans un seul bloc de code, sans aucun autre texte dedans.
- Au-delà de 50 cartes, fais plusieurs fichiers de 50 cartes au plus, avec des ID qui se suivent.

2. LES COLONNES
- ID : identifiant unique, court et stable : un préfixe et un numéro (DROIT-0001). Ne change jamais l'ID d'une carte existante : c'est lui qui permet de mettre une carte à jour.
- Matière (obligatoire), Thème, Leçon, Notion : le classement, du plus large au plus précis. Écris chaque libellé exactement de la même façon sur toutes les cartes. Leçon peut rester vide.
- Type : Connaissance (savoir), Méthode (procédure), Application (cas à résoudre) ou Piège (erreur tentante à démasquer).
- Difficulté : Facile, Moyen ou Difficile.
- Question et Réponse : obligatoires.
- Explication : pourquoi la réponse est juste.
- Astuce / Piège : une phrase qui donne un moyen de vérifier, un repère pour retenir ou le piège classique.

3. QUESTIONS OUVERTES ET QCM
- Question ouverte : un énoncé ; Réponse courte et complète, terminée par un point.
- QCM : dans la colonne Question, l'énoncé, puis une option par ligne, de A) à E). De 2 à 5 options, lettres qui se suivent, sans trou ; toutes les options sont différentes ; une seule est juste.
- Réponse d'un QCM : la lettre et le texte exact de la bonne option, par exemple « C) 20 ».
- N'écris jamais une lettre majuscule de A à E suivie d'une parenthèse fermante ailleurs que devant une option, ni dans l'énoncé, ni dans la réponse d'une question ouverte. Pour désigner des personnes ou des objets, utilise des prénoms ou des noms.

4. MISE EN FORME (affichée par l'application)
- **texte** pour le gras, *texte* pour l'italique, ++texte++ pour le souligné, sur une même ligne.
- Liste : une ligne qui commence par « - » ou par « 1. » ; deux espaces devant pour un second niveau.
- Formule : \\( … \\) dans une phrase, $$ … $$ pour une formule à part (notation LaTeX).
- Jamais de HTML.
- Gras pour les intitulés de rubrique et le résultat final ; souligné pour une négation ou une exception qui change le sens de la question (« n'a ++pas++ été ») ; italique pour une phrase en langue étrangère ou une citation. Jamais pour insister.

5. LE CONTENU
- Une seule tâche par question ; toutes les données utiles figurent dans l'énoncé ; aucun renvoi au cours.
- Mauvaises options d'un QCM : des erreurs réelles et plausibles (oubli d'une étape, confusion de notions), de même forme que la bonne option.
- Explication en rubriques séparées par une ligne vide, intitulés en gras : **Règle :** puis **Ici :** pour appliquer la règle au cas ; pour un calcul, **Méthode :** en une phrase, étapes numérotées, puis **Vérification :**. Pour un QCM, termine par **Pourquoi pas les autres :**, avec une puce par mauvaise option et une ligne vide entre les puces.
- L'astuce ne recopie ni la réponse ni l'explication.
- Varie les notions et les types ; environ 30 % de cartes faciles, 40 % moyennes et 30 % difficiles.
- Typographie française : espace insécable avant « : », « ; », « ? » et « ! », guillemets « », signes × et −, virgule décimale, unité toujours écrite (25 %, 240 km).

6. AVANT DE LIVRER, VÉRIFIE
- les 11 champs sur chaque ligne et tous les guillemets fermés ;
- des ID tous différents ;
- chaque réponse de QCM reprend exactement la lettre et le texte d'une option ;
- aucune Question ni Réponse vide ;
- l'exactitude de chaque réponse et de chaque calcul.

EXEMPLE DE FICHIER (deux cartes : une question ouverte, un QCM)
${AI_PROMPT_EXAMPLE}

MA DEMANDE
Matière et sujets :
Nombre de cartes :
Niveau :
Documents joints :`;
