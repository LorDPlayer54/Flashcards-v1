# Guide d'utilisation (version 1.3.0)

Ce guide s'adresse à l'utilisatrice de l'application publiée (par exemple sur GitHub Pages). Il ne demande aucune compétence technique.

## 1. Installer l'application sur le téléphone

Ouvrez l'adresse de l'application une première fois avec une connexion Internet. L'application se prépare alors pour fonctionner hors connexion (Plus › Application › « Hors connexion : prête »).

**Android (Chrome)**

1. Ouvrez l'adresse dans Chrome.
2. Plus › Application › « Installer l'application », ou menu ⋮ › « Installer l'application » (selon les versions : « Ajouter à l'écran d'accueil »).
3. Ouvrez ensuite l'application depuis son icône « Flashcard ».

**iPhone (Safari)**

1. Ouvrez l'adresse dans Safari (l'installation n'est possible que depuis Safari).
2. Bouton Partager › « Sur l'écran d'accueil » › Ajouter.
3. Ouvrez ensuite l'application depuis son icône.

Important : sur iPhone, l'application installée sur l'écran d'accueil peut disposer de son propre espace de stockage, distinct de celui de Safari. Installez donc l'application **avant** d'importer vos fichiers. Si vous avez déjà travaillé dans Safari : Plus › « Sauvegarder mes données » dans Safari, puis Plus › « Restaurer une sauvegarde » dans l'application installée.

Les données restent toujours sur l'appareil et dans le navigateur où elles ont été créées. Un téléphone et un ordinateur ne partagent pas leurs données ; pour passer de l'un à l'autre, utilisez une sauvegarde.

## 2. Utilisation hors connexion

Une fois l'application ouverte une première fois en ligne, tout fonctionne sans connexion : bibliothèque, recherche, tests, révision programmée, statistiques, saisie de cartes, importation de CSV, sauvegarde et restauration. Un bandeau « Vous êtes hors connexion » le rappelle ; aucune action n'est bloquée.

Seule la recherche d'une mise à jour demande une connexion.

## 3. Sauvegarder ses données

Les données (cartes, classement, collections, tests, progression de révision, historique, réglages) ne sont stockées que sur l'appareil. Si le navigateur est réinitialisé, si l'application est désinstallée ou si le téléphone est perdu, elles sont perdues sans sauvegarde.

Plus › « Sauvegarder mes données » › « Sauvegarder mes données » (v1.3). La sauvegarde est un seul fichier, `flashcards-sauvegarde.json`, remplacé à chaque fois. Sa date figure au début du fichier et dans l'application (« Dernière sauvegarde »).

- **Chrome (ordinateur et Android)** : à la première sauvegarde, choisissez où enregistrer le fichier. Les sauvegardes suivantes le remplacent directement. Si le navigateur demande d'autoriser l'accès au fichier, acceptez. Si le fichier a été déplacé ou supprimé, ou si l'accès est refusé, l'emplacement est demandé de nouveau ; à défaut, le fichier est téléchargé.
- **iPhone et iPad** : choisissez « Enregistrer dans Fichiers », puis le même dossier que la fois précédente, et acceptez de remplacer l'ancienne sauvegarde.
- **Autres navigateurs** : le fichier est téléchargé dans le dossier de téléchargements du navigateur (« Sauvegarde téléchargée »). Certains navigateurs ajoutent un numéro au nom si un fichier du même nom existe déjà : supprimez alors l'ancien.
- Sur Chrome, « Changer l'emplacement » sous le bouton permet de choisir un autre fichier de sauvegarde.

Le résultat s'affiche en une ligne : « Sauvegarde enregistrée le … », « Sauvegarde téléchargée » ou « Sauvegarde annulée ». Si la nouvelle sauvegarde contient nettement moins de cartes ou d'historique que la précédente, l'application demande confirmation avant de la remplacer.

Conservez ce fichier hors du téléphone si possible (ordinateur, stockage en ligne personnel).

L'accueil rappelle de sauvegarder si aucune sauvegarde n'a été faite depuis plus de 7 jours ; il précise si la dernière n'était qu'une tentative dont l'enregistrement n'a pas été confirmé. Une sauvegarde par semaine, et avant tout changement de téléphone ou de navigateur, est recommandée.

Le fichier contient vos cartes et vos résultats : ne le publiez pas et ne le déposez pas dans un dépôt de code.

## 4. Restaurer une sauvegarde

Plus › « Restaurer une sauvegarde » (ou, sur une application vide, le bouton de l'accueil).

1. Choisissez le fichier `.json`. Il est entièrement vérifié **avant toute modification** : fichier tronqué, modifié à la main, endommagé, provenant d'une version plus récente de l'application ou d'une autre application : il est refusé avec la raison, et rien n'est changé.
2. Un tableau compare le contenu de la sauvegarde aux données actuelles de l'appareil. Les éventuelles corrections automatiques sans perte sont annoncées.
3. Si l'appareil contient déjà des données, l'application propose de les copier d'abord (« Copier mes données actuelles ») dans un fichier distinct, `flashcards-avant-restauration.json`, qui ne remplace pas votre sauvegarde habituelle ; ou de cocher que vous n'en avez pas besoin. Seule une écriture directe vérifiée (Chrome) dispense de la case de confirmation. Si la copie a été téléchargée ou partagée (iPhone), vérifiez qu'elle est bien enregistrée (Téléchargements, Fichiers, Drive), puis cochez « J'ai vérifié que le fichier de sauvegarde de mes données actuelles est bien enregistré et que je sais où le retrouver ».
4. « Remplacer mes données par cette sauvegarde », puis confirmer. Le remplacement est complet et se fait en une seule opération : en cas d'incident, les données d'avant restent intactes. L'application redémarre ensuite et affiche « Sauvegarde restaurée ».

Les sauvegardes faites avec les versions précédentes (1.0.0, 1.1.0, 1.2.0 et les versions de développement antérieures) sont acceptées. Une sauvegarde du lot 1 ne contient pas de progression de révision programmée (cette fonction n'existait pas) : l'application le signale.

Si l'application est ouverte dans d'autres onglets au moment d'une restauration, ces onglets sont bloqués par un écran « Page à recharger » dès le début de la restauration : rien ne peut y être modifié. Touchez « Recharger la page » pour retrouver les données à jour.

## 5. Mises à jour

Quand une nouvelle version est publiée, elle est téléchargée en arrière-plan à l'ouverture de l'application (ou via Plus › « Rechercher une mise à jour »). Un bandeau propose alors « Mettre à jour » ou « Plus tard ».

- Le bandeau n'apparaît pas pendant un test ou une correction ; il s'affiche à la fin.
- La mise à jour ne touche pas aux données : cartes, tests en cours et progression sont conservés.
- « Plus tard » : la nouvelle version s'installera à la prochaine fermeture complète de l'application.

La version utilisée est indiquée dans Plus › Application et en bas de l'écran Plus.

## 6. Protection du stockage

Plus › Application › Stockage local indique la place utilisée et si la protection contre l'effacement automatique est activée. Si elle ne l'est pas, « Demander la protection du stockage ». Le navigateur peut refuser ; la sauvegarde régulière reste la seule garantie.

## 7. En cas de problème

| Situation | Que faire |
|---|---|
| « Hors connexion : non disponible » | Ouvrir l'application une fois avec une connexion, attendre quelques secondes, puis vérifier Plus › Application. |
| Le bouton « Installer l'application » n'apparaît pas | Utiliser le menu du navigateur (Android) ou Partager › « Sur l'écran d'accueil » (iPhone). Le bouton n'apparaît pas si l'application est déjà installée. |
| Les données ont disparu après installation sur iPhone | Elles sont restées dans Safari : sauvegarder depuis Safari, restaurer dans l'application installée. |
| Une sauvegarde est refusée | Lire le motif affiché. Les données actuelles n'ont pas été modifiées. Essayer une autre sauvegarde. |
| L'affichage semble ancien après une publication | Plus › « Rechercher une mise à jour », puis « Mettre à jour ». |

## 8. Programme étudié et révisions (version 1.1.0)

**Définir son programme, une fois pour toutes.** Bibliothèque › « Mon programme étudié » (aussi dans Plus). Les matières s'affichent sous forme d'arbre : touchez la flèche d'une ligne pour la déplier, et cochez ce que vous avez déjà étudié en cours : une matière entière, un thème, ou des notions une à une. Une case marquée d'un trait (–) signale un niveau partiellement coché. Le champ de recherche retrouve une notion et déplie son chemin. Chaque case est enregistrée aussitôt. Revenez-y quand vous terminez de nouvelles notions ; vous n'avez rien à choisir au début de chaque séance.

- Une notion importée plus tard reste non étudiée, même si son thème était coché : cochez-la quand vous l'aurez vue.
- Décocher une notion n'efface rien : ses cartes ne sont plus proposées en révision, et reprennent leurs échéances si vous la cochez de nouveau.
- Les tests libres restent possibles sur toute la bibliothèque, y compris les notions non cochées. Ils ne modifient jamais le programme étudié.

**Réviser.** L'onglet Réviser propose deux parcours, sur la même progression :

- **Temps de révision par jour** (v1.3) : choisi à la première ouverture (15, 30, 45 minutes, 1 heure ou une autre durée de 5 à 240 minutes), modifiable dans Plus › « Temps de révision par jour ». Chaque jour, l'application propose de quoi remplir ce temps, à raison d'une minute par carte (une carte revue en fin de séance compte aussi) : d'abord les cartes à revoir, les plus anciennes en premier, puis de nouvelles cartes, en commençant par les notions pas encore abordées. Quelques nouvelles cartes sont proposées chaque jour, sauf pendant un gros rattrapage. Le temps peut se faire en plusieurs séances ; une fois fait, l'écran indique « Révision du jour terminée ». Une séance en cours s'ajuste au temps qui reste : une carte ratée revue en fin de séance prend la place d'une carte pas encore vue, une séance reprise un autre jour suit le temps de ce jour, et si vous réduisez le temps en dessous de ce que vous avez déjà fait, la révision du jour s'arrête (vos réponses sont conservées). Les cartes qui n'ont pas pu entrer passent au lendemain.
- **Révision du jour** (par défaut) : porte sur tout le programme étudié. Touchez « Commencer la révision ».
- **Personnalisée** : choisissez une ou plusieurs matières, thèmes ou notions de votre programme pour concentrer la séance. Elle partage le temps du jour avec la révision du jour.

Avant de commencer, la carte « Votre séance » indique les cartes en retard, à revoir aujourd'hui, nouvelles, et le total. Une carte révisée dans un parcours n'est pas reproposée dans l'autre avant sa prochaine échéance, et les nouvelles cartes du jour sont comptées une seule fois pour les deux parcours.


## 9. Nouvelle présentation (refonte de l'interface)

- **Accueil** : la séance en cours à reprendre apparaît en premier, puis la révision du jour, la régularité de la semaine (un jour compte dès qu'au moins une carte a été évaluée en révision programmée ; les tests libres ne comptent pas) et les accès au test libre et à la bibliothèque. Le soleil ou les étoiles et la salutation suivent l'heure de l'appareil (jour de 6 h à 18 h), quel que soit le thème.
- **Bibliothèque** : le champ de recherche filtre les matières ; « Rechercher … dans les cartes » lance la recherche plein texte. Sur un niveau, « Lancer un test » et « Réviser » sont directement visibles ; en dessous, des tuiles donnent accès aux statistiques, à l'ajout de carte, à la fusion de libellés et, selon le niveau, au programme étudié ou à l'import.
- **Cartes** : pendant une révision ou un test, la carte indique sa catégorie issue de sa dernière évaluation prise en compte (Jamais révisée, À revoir, Difficile, Correct, Facile). Le message « Bonne réponse » ou « Réponse incorrecte » d'un QCM est temporaire.
- **Test libre** : le chronomètre s'active par un interrupteur, qui fait apparaître ses réglages ; « Ordre aléatoire » est un interrupteur ; les filtres (difficulté, type pédagogique, statut de maîtrise) sont dans « Filtres avancés ».
- **Statistiques** : un sélecteur choisit toute la bibliothèque ou une matière. La « Performance par matière » est un indicateur de performance aux exercices (taux de QCM justes et part des questions ouvertes notées « À revoir » ou « Difficile »), pas une mesure de mémorisation ; une matière n'est classée qu'à partir de 10 réponses, et le point fort et le point faible n'apparaissent qu'avec au moins deux matières classées.
- **Bouton Retour** : affiché en haut à gauche dans un cadre arrondi, il indique l'écran de destination et ramène à l'écran d'où l'on vient (par exemple « Plus » pour un réglage ouvert depuis Plus).
- **Importer plusieurs fichiers** : après le choix de plusieurs CSV, l'application les analyse tous et propose « Importer les N fichiers » en une fois. Un fichier déjà importé met à jour sa collection (aucune carte n'est supprimée), les autres créent chacun la leur. Depuis le 12 décembre 2026, la collection de chaque fichier peut être changée sur cet écran : nouvelle collection, ou mise à jour d'une collection existante (par exemple pour une nouvelle version d'un fichier qui porte un autre nom ; la collection retient alors ce nom pour la fois suivante). Un fichier qui demande un choix (colonnes non reconnues, cartes modifiées dans l'application qui seraient remplacées, doublons possibles, deux fichiers vers la même collection) n'est pas importé d'office : il est proposé ensuite, un par un. « Vérifier fichier par fichier » reste disponible.
- **Mise en forme des cartes** : dans les cellules du CSV, `**texte**` s'affiche en gras, `*texte*` en italique et `++texte++` souligné (sur une même ligne) ; une ligne qui commence par `- `, `• ` ou `1. ` devient un élément de liste, et deux espaces devant donnent un second niveau. Les formules ne sont jamais coupées, et un marqueur isolé reste affiché tel quel. Aperçus, extraits de recherche et recherche ignorent ces marqueurs.
- **Figures** (v1.3.2) : un dessin au format SVG, écrit sur une seule ligne dans une cellule, s'affiche sur fond blanc quel que soit le thème : en bloc centré s'il est seul sur sa ligne dans la question, à côté de la lettre dans une proposition, à la hauteur du texte ailleurs. Couleurs permises : `currentColor` et `none`. Une figure non conforme (élément ou attribut hors liste, valeur invalide, plus de 8 000 caractères) est remplacée en entier par « [figure illisible] ». Aperçus, extraits et recherche affichent « [figure : description] », « [tableau] » pour un tableau écrit en formule (dominos, grilles) et « [formule] » pour une autre formule à part. Une formule trop large pour l'écran est réduite (jusqu'à la moitié de sa taille) pour tenir en entier. Pendant les fêtes, les formules à part de la question sont posées sur une feuille claire, comme les figures.
- **Créer des cartes avec une IA** (Plus › Gestion des cartes, et lien sur Plus › Importer un CSV) : trois étapes et un texte prêt à copier dans l'IA de votre choix (« Copier le texte »). Le texte décrit le format du fichier (11 colonnes, QCM de A) à E), mise en forme, contenu attendu) et se termine par la demande à compléter : matière, sujets, nombre de cartes, niveau, documents joints. Le fichier obtenu s'importe comme tout fichier CSV.
- **Temps de révision** : durées proposées en minutes (15, 30, 45, 60 min). « Autre durée » fait apparaître un champ en minutes, entre un bouton − et un bouton + (pas de 5 minutes, de 5 à 240) ; on peut aussi écrire la durée. Le bouton de validation, la confirmation et le menu Plus restent en minutes.
- **Plus** : les réglages sont regroupés par rubrique (votre apprentissage, gestion des cartes, préférences, données, aide, application). « Gestion des cartes » réunit « Importer un CSV », « Créer ou modifier des cartes » (création d'une carte, recherche par mot-clé, parcours Matière › Thème › Leçon › Notion, modification directe d'une carte), « Collections » (suppression de cartes ou de collections) et « Gérer les libellés ». Dans Affichage, « Mode automatique » suit l'apparence de l'appareil ; désactivé, il permet de choisir le mode clair ou sombre.

## 10. Tests libres et mémorisation

Les tests libres et les révisions programmées alimentent le même état de mémorisation. Les règles sont prudentes :

- **Échec** (QCM faux, question ouverte « À revoir » ou « Difficile ») : la carte est rapprochée (revue le lendemain), quelle que soit son échéance.
- **Question ouverte « Correct » ou « Facile »** : la carte progresse sur l'échelle correspondante si elle est proche de son échéance, c'est-à-dire due ou dans le dernier quart de son intervalle (par exemple 7 jours avant pour un intervalle de 30 jours). Plus tôt, la réussite est sans effet.
- **QCM juste** : la carte progresse d'un palier « Correct » seulement si son échéance est atteinte. Plus tôt, la réussite est sans effet.
- **Carte jamais révisée** (v1.3) : elle n'entre pas tout de suite dans les révisions. Ratée, elle passe en tête des nouvelles cartes et arrive dès la prochaine révision ; réussie, cette réponse compte comme sa première bonne réponse, si bien qu'une réussite en révision un autre jour la fait directement passer au palier suivant. Le temps passé en test libre ne compte pas dans le temps de révision du jour.
- **Notions déjà bien retenues** (v1.3) : quand plusieurs cartes d'une notion ont été retrouvées après deux semaines ou plus, les nouvelles cartes de cette notion peuvent revenir moins souvent dès leur première série de deux bonnes réponses. Une carte ratée ensuite reprend le rythme normal. L'application vérifie d'elle-même que ces cartes restent bien retenues.
- **Carte modifiée ou réimportée** (v1.3) : l'application décide seule, sans rien demander. Une correction légère (faute de frappe, ponctuation, mot remplacé) ne change rien à la progression ; un nombre, un signe ou un opérateur modifié n'est jamais traité comme une correction légère. Une question reformulée, ou une réponse corrigée, revient le lendemain pour vérification : réussie, la carte reprend sa place ; ratée, elle repart normalement. Une question entièrement différente repart comme nouvelle carte, et ce que vous saviez de sa notion reste compté.
- **Une seule évaluation compte par carte et par jour.** Répéter une question le même jour ne la fait pas progresser davantage ; un échec, en revanche, remplace une réussite du jour. Une révision programmée faite après un test libre le même jour remplace l'évaluation du test.
- Les évaluations antérieures à cette version ne sont pas recalculées. Les tests libres ne comptent pas dans la régularité de l'Accueil.

**Après une autoévaluation**, la carte reste affichée avec la réponse : touchez « Suivant » (ou « Voir le bilan » à la dernière question) pour continuer. Il en va de même en révision après la note d'un QCM juste.

**Chronomètre de la révision** : chaque séance de révision dispose d'un temps indicatif d'une minute par carte prévue. Il démarre seul, peut être mis en pause et n'interrompt jamais la séance : une fois le temps écoulé, le dépassement s'affiche (« +02:15 »). Le bilan indique la durée réelle et le temps prévu. Le temps est compté lorsque l'application est affichée et enregistré régulièrement : un rechargement n'en perd au plus que quelques secondes.

**Apparence** : en mode automatique, l'application suit le réglage clair ou sombre de l'appareil, sans tenir compte de l'heure. Si elle passe en sombre en journée, vérifiez le réglage d'apparence du téléphone (mode sombre programmé, économiseur de batterie) ou un mode sombre forcé du navigateur.
