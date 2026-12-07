# Flashcard 1.3.0 : note de validation et de publication

Date : 7 décembre 2026. Auteur : Al (Alioun Badara Sane). Branche : `version-1.3.0`. Commit : celui de `git log -1` sur cette branche, indiqué dans la note de livraison et dans le commentaire de l'archive des sources. Aucun déploiement effectué.

## Contenu de la version

Récapitulatif des nouveautés : `README.md`, section « Nouveautés de la version 1.3.0 ». Lots A à E validés par Al, retours d'essai du 7 décembre 2026 compris, puis :

- **Gestion des cartes** (Plus) : « Importer un CSV », « Créer ou modifier des cartes », « Collections » et « Gérer les libellés ». Écran `#/cards` (`src/ui/screens/CardManager.tsx`) : création, recherche par mot-clé, parcours Matière › Thème › Leçon › Notion, modification directe ; formulaire existant (`CardEdit.tsx`) avec choix des libellés existants ou nouveau libellé ; retour au même niveau ou à la même recherche après l'enregistrement.
- **Messages de la version finale** : sauvegarde et copie avant restauration annoncées en une ligne, sans explication technique ; téléchargement direct là où aucun choix d'emplacement n'est possible ; écran de secours du test libre réduit à une phrase.
- Version **1.3.0** (`package.json`, `package-lock.json`, affichée dans Plus › Application). Workflow : `npm run fixtures` avant les tests.

Inchangés : algorithme et règles de mémorisation validés, format de sauvegarde (version 3, lecture des formats 1 à 3), identifiants techniques historiques. Base IndexedDB en version 5 (migrations additives des lots A et C). Calendrier saisonnier de 2026 sans reconduction (`SEASONS_EVERY_YEAR = false`). Simulateur de dates absent de la version de production (présent seulement avec `npm run build:revue`).

## Vérifications

Les résultats chiffrés de la livraison figurent dans la note de livraison. Contrôles à rejouer :

- `npm run check:private`, `npm run typecheck`, `npm run fixtures`, `npm test`, `npm run build`.
- Chrome automatisé (simulations, pas des appareils réels), build servi localement : `docs/e2e/upgrade120.mjs` (mise à jour 1.2.0 → 1.3.0 à la même adresse : bandeau, base, données, cache, hors connexion, réouverture hors connexion), `gestion-cartes.mjs`, `lotC-sauvegarde.mjs`, `lotD-ecrans.mjs`, `lotE-saisons.mjs`, `retours-selection.mjs`, `retours-navigation-import.mjs`. Prérequis indiqués en tête de chaque script.

## Publication sur GitHub Pages

Le workflow `.github/workflows/deploy.yml` se déclenche sur un envoi vers **`main`** ou manuellement (Actions › Publier sur GitHub Pages › Run workflow). Il refait le contrôle des données privées, les types, la génération des CSV fictifs, les tests et la construction, puis publie `dist/`.

1. Dans l'application en ligne (1.2.0) : Plus › Sauvegarder mes données.
2. Dans la copie locale du dépôt GitHub, sur la branche publiée, à jour et sans modification en cours (`git status`) : vérifier que son contenu est bien la 1.2.0.
3. Remplacer le contenu du dépôt par celui de l'archive des sources, en gardant `.git` :
   ```
   unzip Flashcard-1.3.0-sources.zip -d /tmp/fc130
   rsync -a --delete --exclude .git --exclude node_modules --exclude dist /tmp/fc130/Flashcard-1.3.0/ ./
   git add -A
   git commit -m "Flashcard 1.3.0"
   ```
   Contrôle local facultatif : `npm ci && npm run check:private && npm run typecheck && npm run fixtures && npm test && npm run build`.
4. Vérifier la branche par défaut (`git ls-remote --symref origin HEAD`) et Settings › Pages › Source : « GitHub Actions ».
5. Envoyer : `git push origin main`. Si la branche publiée s'appelle `master`, lancer le workflow à la main sur `master`, ou ajouter `master` à `on.push.branches`.
6. Ouvrir l'application installée : le bandeau « Mettre à jour » apparaît (hors d'un test en cours). Après la mise à jour, la question du temps de révision est posée une fois ; cartes, progression, historique, réglages et programme étudié sont conservés.

Publication manuelle (autre hébergement HTTPS) : copier le contenu du dossier `dist/` de `Flashcard-1.3.0-dist.zip` à la même adresse que la version actuelle (`base: './'`, chemins relatifs).

## Précautions pour les données des utilisateurs

- Publier à la même adresse (même origine et même chemin) : une autre adresse crée une application distincte, sans les données.
- Ne pas modifier : base `flashcards-ena`, clés `flashcards-ena:*`, canal `flashcards-ena`, préfixe de cache `flashcards-ena-`, `id`/`scope`/`start_url` du manifeste, format `flashcards-ena-backup`.
- Conseiller une sauvegarde avant la mise à jour.

## Limites

- Essais sur iPhone et Android réels : rendu de la version de revue validé par Al sur téléphone ; mise à jour depuis la 1.2.0, hors connexion et sauvegarde vérifiés dans Chrome automatisé seulement.
- Sur iPhone, « Enregistrer dans Fichiers » n'est disponible qu'à l'adresse https publiée ; une version ouverte par une adresse http locale télécharge le fichier.
- Sauvegardes réelles des versions 1.0.0 et 1.1.0 non reçues : lecture des formats 1 à 3 vérifiée sur des fichiers reconstitués.
