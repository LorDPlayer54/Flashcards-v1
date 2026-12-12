// Version 1.3.0 : Plus › Gestion des cartes et écran « Créer ou modifier des cartes » (Chrome automatisé, pas un appareil réel).
// Prérequis : build servi sur BASE ; sauvegarde fictive en JSON (DEMO) ; Chrome (CHROME).
import { chromium } from 'playwright-core';
import { execSync } from 'node:child_process';

const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/app/index.html?v=gc';
const DEMO = process.env.DEMO ?? '/tmp/lotd-demo.json';
const PROFILE = process.env.PROFILE ?? '/tmp/pw-gc';
execSync(`rm -rf ${PROFILE}`);
const ctx = await chromium.launchPersistentContext(PROFILE, { executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, serviceWorkers: 'block', viewport: { width: 390, height: 844 }, locale: 'fr-FR', timezoneId: 'Africa/Abidjan' });
const page = ctx.pages()[0];
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('dialog', (d) => d.accept());
const checks = [];
const ok = (c, l) => {
  checks.push(!!c);
  console.log(c ? 'OK     ' : 'ÉCHEC  ', l);
};
const hash = () => page.evaluate(() => decodeURIComponent(location.hash.replace(/\+/g, ' ')));
const main = async () => (await page.locator('main').innerText()).replace(/\s+/g, ' ');
const daily = async () => {
  if (await page.getByText('Combien de temps voulez-vous réviser par jour ?').isVisible().catch(() => false)) {
    await page.getByRole('button', { name: /^30 min/ }).click();
    await page.getByRole('button', { name: /Valider/ }).click();
    await page.waitForTimeout(300);
  }
};
const cardsWhere = (pred) =>
  page.evaluate(
    (src) =>
      new Promise((resolve) => {
        const rq = indexedDB.open('flashcards-ena');
        rq.onsuccess = () => {
          const q = rq.result.transaction('cards').objectStore('cards').getAll();
          q.onsuccess = () => {
            rq.result.close();
            resolve(q.result.filter(new Function('c', `return ${src}`)));
          };
        };
      }),
    pred,
  );

await page.goto(BASE);
await page.getByText('Combien de temps voulez-vous réviser par jour ?').waitFor();
await daily();
await page.goto(BASE + '&r=1#/restore');
await page.waitForTimeout(600);
await page.setInputFiles('input[type=file]', DEMO);
await page.getByText('2. Contenu de la sauvegarde').waitFor();
await page.getByRole('button', { name: 'Remplacer mes données par cette sauvegarde' }).click();
await page.waitForTimeout(2500);
await page.getByText('Combien de temps voulez-vous réviser par jour ?').waitFor({ timeout: 6000 }).catch(() => undefined);
await daily();
const total = (await cardsWhere('true')).length;

// ---- Plus : bloc « Gestion des cartes » ----
await page.goto(BASE + '&r=2#/more');
await page.waitForTimeout(500);
const rows = await page.locator('.setting-group', { hasText: 'Gestion des cartes' }).locator('.setting-title').allInnerTexts();
// 12 décembre 2026 : « Créer des cartes avec une IA » ajouté après « Importer un CSV »
ok(JSON.stringify(rows) === JSON.stringify(['Importer un CSV', 'Créer des cartes avec une IA', 'Créer ou modifier des cartes', 'Collections', 'Gérer les libellés']), `Plus › Gestion des cartes : ${rows.join(' | ')}`);
ok(!(await main()).includes('Ajouter une carte'), 'Plus : l’ancienne entrée « Ajouter une carte » est remplacée');
await page.goto(BASE + '&r=2#/more?p=import');
await page.waitForTimeout(500);
// 12 décembre 2026 : second accès, « Créer des cartes avec une IA »
ok((await page.locator('a.compact-picker').count()) === 2 && (await page.locator('a.compact-picker', { hasText: 'Créer des cartes avec une IA' }).count()) === 1 && (await page.getByRole('button', { name: 'Sélectionner' }).count()) === 0, 'Importer un CSV : choix des fichiers et imports récents, sans la gestion des collections');
await page.goto(BASE + '&r=2#/more?p=collections');
await page.waitForTimeout(500);
ok((await page.getByRole('button', { name: 'Sélectionner' }).count()) === 1 && (await page.locator('a.compact-picker', { hasText: 'Importer un CSV' }).count()) === 1, 'Collections : gestion et suppression, avec un accès à l’import');

// ---- Créer une carte depuis l'accueil de l'écran, avec de nouveaux libellés ----
await page.goto(BASE + '&r=3#/more');
await page.waitForTimeout(400);
await page.locator('a.setting-row', { hasText: 'Créer ou modifier des cartes' }).click();
await page.waitForTimeout(600);
ok((await hash()) === '#/cards' && (await page.locator('.create-card').innerText()).includes('Créer une carte'), 'écran ouvert : bouton « Créer une carte » en tête');
await page.locator('.create-card').click();
await page.waitForTimeout(600);
ok((await page.inputValue('#f-matiere')) === '' && (await page.locator('#f-matiere option').first().innerText()) === 'Choisir une matière', 'création : matière à choisir parmi les libellés existants');
await page.selectOption('#f-matiere', { label: 'Nouveau libellé…' });
await page.fill('#f-matiere-new', 'Géographie');
await page.selectOption('#f-theme', { label: 'Nouveau libellé…' });
await page.fill('#f-theme-new', 'Europe');
await page.selectOption('#f-notion', { label: 'Nouveau libellé…' });
await page.fill('#f-notion-new', 'Capitales');
await page.fill('#f-question', 'Quelle est la capitale du Portugal ?');
await page.fill('#f-reponse', 'Lisbonne.');
const navTab = await page.locator('.bottom-nav a.active').innerText();
await page.getByRole('button', { name: 'Ajouter la carte' }).click();
await page.waitForTimeout(900);
const geo = await cardsWhere("c.matiere === 'Géographie'");
ok(geo.length === 1 && geo[0].theme === 'Europe' && geo[0].notion === 'Capitales' && !geo[0].lecon, 'carte créée avec de nouveaux libellés (Géographie › Europe › Capitales)');
ok((await hash()) === '#/cards' && (await main()).includes('Carte ajoutée.') && (await main()).includes('Géographie'), 'retour à l’écran, confirmation en une ligne, nouvelle matière listée');
ok(navTab.trim() === 'Plus', `formulaire ouvert depuis Plus : onglet « ${navTab.trim()} » actif`);

// ---- Parcours Matière › Thème › Leçon › Notion, création préremplie ----
for (const l of ['Économie', 'Macroéconomie', 'Politique monétaire', 'Taux directeur']) {
  await page.locator('.list-row', { hasText: l }).first().click();
  await page.waitForTimeout(400);
}
const levelHash = await hash();
const before = (await cardsWhere("c.notion === 'Taux directeur'")).length;
ok(levelHash.includes('Taux directeur') && (await page.locator('.edit-row').count()) > 0, `parcours jusqu’à la notion : ${await page.locator('.edit-row').count()} cartes affichées`);
await page.locator('.create-card').click();
await page.waitForTimeout(600);
const pre = [await page.inputValue('#f-matiere'), await page.inputValue('#f-theme'), await page.inputValue('#f-lecon'), await page.inputValue('#f-notion')];
ok(JSON.stringify(pre) === JSON.stringify(['Économie', 'Macroéconomie', 'Politique monétaire', 'Taux directeur']), `création depuis le niveau : classement prérempli (${pre.join(' › ')})`);
await page.locator('.segmented[aria-label="Format de la question"] button', { hasText: 'QCM' }).click();
await page.fill('#f-question', 'Quel organe fixe le taux directeur dans la zone euro ?');
await page.fill('#f-opt-A', 'La BCE');
await page.fill('#f-opt-B', 'Le Trésor');
await page.check('#f-correct-A');
await page.getByRole('button', { name: 'Ajouter la carte' }).click();
await page.waitForTimeout(900);
const after = await cardsWhere("c.notion === 'Taux directeur'");
ok(after.length === before + 1 && after.some((c) => c.formatQuestion === 'mcq' && c.correctOptionId === 'A'), 'QCM créé dans la notion');
ok((await hash()) === levelHash && (await main()).includes('Carte ajoutée.'), 'retour au même niveau après l’ajout');

// ---- Recherche, modification directe, retour avec la recherche ----
await page.goto(BASE + '&r=4#/cards');
await page.waitForTimeout(500);
await page.fill('.search-field input', 'capitale du Portugal');
await page.press('.search-field input', 'Enter');
await page.waitForTimeout(800);
ok((await page.locator('.edit-row').count()) === 1, 'recherche par mot-clé : 1 carte trouvée');
await page.locator('.edit-row').first().click();
await page.waitForTimeout(600);
ok((await page.locator('h1.top-title').innerText()).includes('Modifier la carte') && (await hash()).endsWith('/edit'), 'la carte s’ouvre directement en modification');
await page.selectOption('#f-matiere', 'Calcul');
ok((await page.inputValue('#f-theme')) === '' && (await page.inputValue('#f-notion')) === '', 'matière changée : thème et notion inexistants sous elle retirés');
await page.selectOption('#f-matiere', { label: 'Géographie' });
await page.selectOption('#f-theme', 'Europe');
await page.selectOption('#f-notion', 'Capitales');
await page.fill('#f-reponse', 'Lisbonne, au bord du Tage.');
ok((await page.getByRole('dialog').count()) === 0, 'aucune question sur la progression');
await page.getByRole('button', { name: 'Enregistrer' }).click();
await page.waitForTimeout(900);
const edited = (await cardsWhere("c.matiere === 'Géographie'"))[0];
ok(edited.reponse === 'Lisbonne, au bord du Tage.' && edited.notion === 'Capitales', 'carte modifiée');
ok((await hash()).includes('q=capitale') && (await page.inputValue('.search-field input')) === 'capitale du Portugal' && (await main()).includes('Carte enregistrée.'), 'retour sur la recherche, critère conservé');

// ---- Abandon d'une modification ----
await page.locator('.edit-row').first().click();
await page.waitForTimeout(500);
await page.fill('#f-reponse', 'Brouillon');
await page.getByRole('button', { name: 'Annuler' }).first().click();
await page.getByRole('button', { name: 'Abandonner les modifications' }).click();
await page.waitForTimeout(600);
ok((await hash()).includes('q=capitale') && (await cardsWhere("c.matiere === 'Géographie'"))[0].reponse === 'Lisbonne, au bord du Tage.', 'modification abandonnée : retour sur la recherche, carte inchangée');

// ---- Modification depuis la fiche de la bibliothèque : parcours inchangé ----
const id = edited.cardId;
await page.goto(BASE + `&r=5#/card/${encodeURIComponent(id)}`);
await page.waitForTimeout(600);
await page.getByRole('link', { name: /Modifier/ }).first().click();
await page.waitForTimeout(500);
await page.fill('#f-explication', 'Capitale depuis 1255.');
await page.getByRole('button', { name: 'Enregistrer' }).click();
await page.waitForTimeout(900);
ok((await hash()) === `#/card/${id}` && (await cardsWhere(`c.cardId === ${JSON.stringify(id)}`))[0].explication === 'Capitale depuis 1255.', 'depuis la fiche : modification puis retour à la fiche');

// ---- Retour et affichage ----
await page.goto(BASE + '&r=6#/more');
await page.waitForTimeout(400);
await page.locator('a.setting-row', { hasText: 'Créer ou modifier des cartes' }).click();
await page.waitForTimeout(500);
await page.locator('.back-link').first().click();
await page.waitForTimeout(400);
ok((await hash()) === '#/more', 'Retour depuis l’écran : Plus');
for (const width of [320, 430]) {
  await page.setViewportSize({ width, height: 800 });
  for (const route of ['#/cards', `#/cards?n=${encodeURIComponent(levelHash.split('n=')[1] ?? '')}`, '#/card/new']) {
    await page.goto(BASE + `&r=w${width}${route}`);
    await page.waitForTimeout(500);
    const over = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    if (over) ok(false, `débordement à ${width} px sur ${route}`);
  }
}
ok(true, 'aucun débordement horizontal à 320 et 430 px (écran, niveau, formulaire)');
ok((await cardsWhere('true')).length === total + 2, `aucune carte perdue ni dupliquée (${total} + 2)`);
ok(errors.length === 0, `aucune erreur de page (${errors.join(' | ')})`);
console.log(`${checks.filter(Boolean).length}/${checks.length}`);
await ctx.close();
process.exit(checks.every(Boolean) ? 0 : 1);
