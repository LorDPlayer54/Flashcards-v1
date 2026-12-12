// v1.3 (lot D) : écarts avec les maquettes de novembre et habillage des écrans des lots A à C, dans Chrome sans interface
// (simulation, pas un appareil réel). Prérequis : build servi sur BASE et sauvegarde 1.2.0 en JSON (BACKUP_120, extraite de
// src/backup/fixtures/sauvegarde-1.2.0-fictive.ts).
import { chromium } from 'playwright-core';
import { execSync } from 'node:child_process';

const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/app/index.html?v=lotd';
const BACKUP_120 = process.env.BACKUP_120 ?? '/tmp/lotc-v120.json';
const PROFILE = '/tmp/pw-lotd';
execSync(`rm -rf ${PROFILE}`);
const checks = [];
const ok = (cond, label) => {
  checks.push([Boolean(cond), label]);
  console.log(cond ? 'OK     ' : 'ÉCHEC  ', label);
};
const ctx = await chromium.launchPersistentContext(PROFILE, { executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, serviceWorkers: 'block', viewport: { width: 390, height: 844 }, locale: 'fr-FR', timezoneId: 'Africa/Abidjan' });
const page = ctx.pages()[0] ?? (await ctx.newPage());
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('dialog', (d) => d.accept());
const go = async (route) => {
  await page.goto(`${BASE}&r=${Date.now()}${route}`);
  await page.waitForTimeout(700);
};
const main = () => page.locator('main').innerText();
const count = (store) =>
  page.evaluate((s) => new Promise((res) => {
    const r = indexedDB.open('flashcards-ena');
    r.onsuccess = () => { const q = r.result.transaction(s).objectStore(s).count(); q.onsuccess = () => { res(q.result); r.result.close(); }; };
  }), store);

// Données : sauvegarde 1.2.0 fictive restaurée
await page.goto(BASE);
await page.getByText('Combien de temps voulez-vous réviser par jour ?').waitFor();
await page.getByRole('button', { name: /^30 min/ }).click();
await page.getByRole('button', { name: /Valider/ }).click();
await go('#/restore');
await page.setInputFiles('input[type=file]', BACKUP_120);
await page.getByText('2. Contenu de la sauvegarde').waitFor();
await page.getByRole('button', { name: 'Remplacer mes données par cette sauvegarde' }).click();
await page.waitForTimeout(2500);
// la page se recharge après la restauration : attendre la question du temps de révision si elle doit revenir
await page.getByText('Combien de temps voulez-vous réviser par jour ?').waitFor({ timeout: 6000 }).catch(() => undefined);
if (await page.getByText('Combien de temps voulez-vous réviser par jour ?').isVisible()) {
  await page.getByRole('button', { name: /^30 min/ }).click();
  await page.getByRole('button', { name: /Valider/ }).click();
}

// 12 décembre 2026 : attendre la fin du rechargement après la restauration (sinon la navigation suivante peut être perdue)
await page.getByText(/Sauvegarde restaurée/).waitFor({ timeout: 10000 }).catch(() => undefined);
await page.waitForTimeout(500);

// Réglages V3 : un seul interrupteur, textes de la maquette
await go('#/more?p=testing');
let t = await main();
ok((await page.locator('[role=switch]').count()) === 1 && t.includes('Choisissez quand les corrections apparaissent dans un nouveau test.') && t.includes('Vous pourrez changer ce choix avant de commencer un test.') && !/révisions programmées|dernier test/i.test(t), 'Tests libres : un interrupteur, textes de la maquette V3');

// Collections V2 : nombre de cartes et de fichiers, « Supprimer » par collection avec confirmation, rien n'est supprimé à l'annulation
await go('#/more?p=collections'); // 1.3.0 : les collections ont leur propre page (Plus › Gestion des cartes)
t = await main();
ok(/Gestion des cartes/i.test(t) && /11 cartes · 1 fichier/.test(t) && t.includes('Vous pouvez supprimer une collection'), 'Collections : surtitre, cartes et fichiers par collection, aide');
await page.getByRole('button', { name: /^Supprimer la collection/ }).first().click();
const modal = await page.locator('[role=dialog]').innerText();
ok(/Supprimer définitivement/.test(modal) && /11 cartes seront supprimées/.test(modal) && /collection entière/.test(modal), 'Collections : « Supprimer » ouvre la confirmation de la collection entière');
await page.getByRole('button', { name: 'Annuler' }).click();
ok((await count('cards')) === 11 && (await page.locator('[role=dialog]').count()) === 0, 'Collections : annulation sans suppression');

// Recherche et Libellés : échelle des maquettes figées
await go('#/search');
await page.fill('input[type=search]', 'Conseil');
await page.waitForTimeout(800);
// Tailles relatives à la taille du texte choisie (la sauvegarde 1.2.0 fictive utilise « Grande »)
const rem = () => page.evaluate(() => parseFloat(getComputedStyle(document.documentElement).fontSize));
const q = await page.evaluate(() => { const e = document.querySelector('.search-q'); const s = e && getComputedStyle(e); return s ? [parseFloat(s.fontSize), s.fontWeight, s.webkitLineClamp] : []; });
ok(q[0] === 0.8125 * (await rem()) && q[1] === '800' && q[2] === '2', `Recherche : question des résultats à 13 px pour un texte normal, sur 2 lignes au plus (${q.join(' ')}, base ${await rem()} px)`);
await go('#/labels');
const h2 = await page.evaluate(() => parseFloat(getComputedStyle(document.querySelector('.labels-v1 h2')).fontSize));
ok(h2 === 1.0625 * (await rem()), `Libellés : titres de section à 17 px pour un texte normal (${h2} px, base ${await rem()} px)`);

// Sauvegarde : état, bouton et résultat réunis
await go('#/more?p=backup');
const box = await page.evaluate(() => { const c = document.querySelector('.backup-card'); const b = c?.querySelector('button'); return { date: c?.querySelector('.backup-date')?.textContent, button: b?.textContent }; });
ok(box.date === '14 octobre 2026 à 18:00' && box.button === 'Sauvegarder mes données', `Sauvegarde : date et bouton dans le même bloc (${JSON.stringify(box)})`);

// Largeurs des maquettes, clair et sombre : aucun débordement horizontal.
// La sauvegarde 1.2.0 fictive impose le mode sombre et le texte agrandi : le mode est donc fixé ici dans l'application
// (réglage Affichage), puis contrôlé sur le rendu (couleur de fond effective), et non déduit de la préférence système.
const setAppearance = (theme, text) =>
  page.evaluate(([theme, text]) => new Promise((res) => {
    const value = { theme, text };
    localStorage.setItem('flashcards-ena:appearance', JSON.stringify(value));
    const r = indexedDB.open('flashcards-ena');
    r.onsuccess = () => { const tx = r.result.transaction('settings', 'readwrite'); tx.objectStore('settings').put({ key: 'appearance', value }); tx.oncomplete = () => { r.result.close(); res(); }; };
  }), [theme, text]);
const MODES = [
  // Préférence système opposée au réglage choisi : c'est bien le réglage de l'application qui s'applique
  { label: 'clair choisi dans l’application', theme: 'light', text: 'normal', scheme: 'dark', dark: false },
  { label: 'sombre choisi dans l’application', theme: 'dark', text: 'normal', scheme: 'light', dark: true },
  { label: 'automatique, appareil en clair', theme: 'system', text: 'normal', scheme: 'light', dark: false },
  { label: 'automatique, appareil en sombre', theme: 'system', text: 'normal', scheme: 'dark', dark: true },
  { label: 'sombre et texte agrandi (réglages de la sauvegarde)', theme: 'dark', text: 'large', scheme: 'dark', dark: true },
];
const ROUTES = ['#/more', '#/more?p=testing', '#/more?p=import', '#/more?p=collections', '#/cards', '#/more?p=backup', '#/more?p=time', '#/search', '#/labels', '#/', '#/review', '#/restore'];
for (const m of MODES) {
  await setAppearance(m.theme, m.text);
  const overflow = [];
  const wrongMode = [];
  let views = 0;
  for (const route of ROUTES)
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.emulateMedia({ colorScheme: m.scheme });
      await go(route);
      const r = await page.evaluate(() => {
        const [R, G, B] = getComputedStyle(document.body).backgroundColor.match(/\d+/g).map(Number);
        return { ov: document.documentElement.scrollWidth - document.documentElement.clientWidth, dark: 0.2126 * R + 0.7152 * G + 0.0722 * B < 128, large: document.documentElement.dataset.text === 'large' };
      });
      views++;
      if (r.ov > 0) overflow.push(`${route} ${width}`);
      if (r.dark !== m.dark || r.large !== (m.text === 'large')) wrongMode.push(`${route} ${width}`);
    }
  ok(wrongMode.length === 0, `${m.label} : rendu effectivement ${m.dark ? 'sombre' : 'clair'}${m.text === 'large' ? ', texte agrandi' : ''} sur ${views} vues${wrongMode.length ? ` (écarts : ${wrongMode.join(' ; ')})` : ''}`);
  ok(overflow.length === 0, `${m.label} : 320, 360 et 390 px sans débordement${overflow.length ? ` (${overflow.join(' ; ')})` : ''}`);
}
await setAppearance('system', 'normal');

// « Réduire les animations » du téléphone : appliqué automatiquement, sans bouton
for (const reducedMotion of ['no-preference', 'reduce']) {
  await page.emulateMedia({ reducedMotion, colorScheme: 'light' });
  await go('#/more?p=testing');
  const m = await page.evaluate(() => [...document.querySelectorAll('*')].filter((e) => { const s = getComputedStyle(e); return parseFloat(s.transitionDuration) > 0 || (s.animationName !== 'none' && parseFloat(s.animationDuration) > 0); }).length);
  if (reducedMotion === 'no-preference') ok(m > 0, `animations présentes par défaut (${m} élément(s))`);
  else ok(m === 0 && !/animation|mouvement/i.test(await page.locator('body').innerText()), 'réglage du téléphone « Réduire les animations » : aucune animation, aucun bouton');
}

ok(errors.length === 0, `aucune erreur JavaScript (${errors.join(' ; ')})`);
await ctx.close();
const failed = checks.filter(([c]) => !c);
console.log(`\n${checks.length - failed.length}/${checks.length} vérifications réussies`);
process.exit(failed.length ? 1 : 0);
