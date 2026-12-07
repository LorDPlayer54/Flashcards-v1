// v1.3 (lot C) : sauvegarde unique dans Chrome (sans interface, Playwright). Simulation, pas un appareil réel :
//  - le sélecteur de fichier natif de Chrome n'est pas pilotable ; showSaveFilePicker est remplacé par une fonction
//    qui renvoie un VRAI fichier du navigateur (FileSystemFileHandle du système de fichiers privé d'origine) : écriture,
//    relecture, conservation de l'accès dans IndexedDB et réouverture de l'application sont donc réels ;
//  - l'iPhone est simulé dans Chrome (identité d'iPhone, feuille de partage remplacée par une fonction).
// Prérequis : build servi sur BASE (par exemple python3 -m http.server 8765 --directory <dossier contenant app -> dist>)
// et une sauvegarde 1.2.0 en JSON (BACKUP_120, extraite de src/backup/fixtures/sauvegarde-1.2.0-fictive.ts).
import { chromium } from 'playwright-core';
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/app/index.html?v=lotc';
const BACKUP_120 = process.env.BACKUP_120 ?? '/tmp/lotc-v120.json';
const PROFILE = '/tmp/pw-lotc';
execSync(`rm -rf ${PROFILE}`);
const checks = [];
const ok = (cond, label) => {
  checks.push([Boolean(cond), label]);
  console.log(cond ? 'OK     ' : 'ÉCHEC  ', label);
};

const ctx = await chromium.launchPersistentContext(PROFILE, {
  executablePath: process.env.CHROME ?? '/usr/bin/google-chrome',
  headless: true,
  serviceWorkers: 'block',
  viewport: { width: 390, height: 844 },
  locale: 'fr-FR',
  timezoneId: 'Africa/Abidjan',
  acceptDownloads: true,
});
// Chrome : choix d'emplacement simulé, fichier réel (système de fichiers privé d'origine)
await ctx.addInitScript(() => {
  if (localStorage.getItem('e2e:iphone') === '1') return;
  window.showSaveFilePicker = async (o) => {
    localStorage.setItem('e2e:picks', String(Number(localStorage.getItem('e2e:picks') ?? 0) + 1));
    localStorage.setItem('e2e:lastName', o.suggestedName);
    if (localStorage.getItem('e2e:picker') === 'cancel') throw new DOMException('choix annulé', 'AbortError');
    const root = await navigator.storage.getDirectory();
    const h = await root.getFileHandle(o.suggestedName, { create: true });
    // Comme la vraie fenêtre (spécification, étape 7) : un fichier existant choisi est vidé
    const w = await h.createWritable();
    await w.close();
    return h;
  };
});
const page = ctx.pages()[0] ?? (await ctx.newPage());
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('dialog', (d) => d.accept());
// Lot D : le résultat d'une sauvegarde s'affiche sous le bouton (.backup-result)
const STATUS = '.backup-result[role=status], .notice[role=status]';
const status = () => page.locator(STATUS).first().innerText().catch(() => '');
const waitStatus = async (re) => {
  await page.waitForFunction(([src, sel]) => new RegExp(src).test(document.querySelector(sel)?.textContent ?? ''), [re.source, STATUS], { timeout: 15000 });
  return status();
};
const fileText = (name) =>
  page.evaluate(async (n) => {
    const root = await navigator.storage.getDirectory();
    try {
      return await (await (await root.getFileHandle(n)).getFile()).text();
    } catch {
      return null;
    }
  }, name);
const picks = () => page.evaluate(() => Number(localStorage.getItem('e2e:picks') ?? 0));
const saveButton = () => page.getByRole('button', { name: /^Sauvegarder mes données/ });
const openBackupPage = async () => {
  await page.goto(BASE + '#/more?p=backup');
  await page.locator('#backup-state').waitFor();
};

// 1. Restauration d'une sauvegarde écrite par la 1.2.0
await page.goto(BASE);
const chooseTime = async () => {
  await page.getByRole('button', { name: /^30 min/ }).click();
  await page.getByRole('button', { name: /Valider/ }).click();
  await page.getByText('Combien de temps voulez-vous réviser par jour ?').waitFor({ state: 'detached' });
};
await page.getByText('Combien de temps voulez-vous réviser par jour ?').waitFor();
await chooseTime();
await page.goto(BASE + '#/restore');
await page.setInputFiles('input[type=file]', BACKUP_120);
await page.getByText('2. Contenu de la sauvegarde').waitFor();
await page.getByRole('button', { name: 'Remplacer mes données par cette sauvegarde' }).click();
// Après rechargement : la sauvegarde 1.2.0 n'a pas de temps de révision par jour, l'application le demande (lot A)
await page.getByText(/Sauvegarde restaurée|Combien de temps voulez-vous réviser par jour/).first().waitFor({ timeout: 20000 });
if (await page.getByText('Combien de temps voulez-vous réviser par jour ?').isVisible()) await chooseTime();
const db = await page.evaluate(
  () =>
    new Promise((resolve) => {
      const r = indexedDB.open('flashcards-ena');
      r.onsuccess = async () => {
        const d = r.result;
        const count = (s) => new Promise((ok2) => (d.transaction(s).objectStore(s).count().onsuccess = (e) => ok2(e.target.result)));
        resolve({ version: d.version, stores: [...d.objectStoreNames].sort(), cards: await count('cards'), log: await count('reviewLog'), states: await count('reviewStates') });
        d.close();
      };
    }),
);
ok(db.version === 5 && db.stores.includes('device'), `base IndexedDB « flashcards-ena » en version 5 avec le magasin « device » (${db.stores.join(', ')})`);
ok(db.cards === 11 && db.log === 32 && db.states === 10, `sauvegarde 1.2.0 restaurée : ${db.cards} cartes, ${db.states} états, ${db.log} lignes d'historique`);

// 2. Première sauvegarde : emplacement choisi une fois
await openBackupPage();
ok((await page.locator('main').innerText()).includes('14 octobre 2026 à 18:00'), 'date de la sauvegarde restaurée affichée comme dernière sauvegarde');
await page.screenshot({ path: '/tmp/lotc-page.png', fullPage: true });
await saveButton().click();
let s = await waitStatus(/Sauvegarde enregistrée le/);
ok(/^Sauvegarde enregistrée le \d+ décembre 2026 à \d\d:\d\d\.$/.test(s), `première sauvegarde annoncée après écriture, en une ligne : ${s}`);
let text = await fileText('flashcards-sauvegarde.json');
let json = JSON.parse(text);
ok((await picks()) === 1 && json.format === 'flashcards-ena-backup' && json.counts.cards === 11, 'fichier écrit au nom fixe, format habituel, 11 cartes');
ok(text.startsWith('{"label":"Sauvegarde Flashcard du '), `date en clair au début du fichier : ${json.label}`);
const firstAt = json.exportedAt;

// 3. Nouvelle visite : le même fichier est remplacé sans nouvelle demande (accès conservé dans IndexedDB)
await page.waitForTimeout(1100);
await page.reload();
await openBackupPage();
await saveButton().click();
s = await waitStatus(/Sauvegarde enregistrée le/);
json = JSON.parse(await fileText('flashcards-sauvegarde.json'));
ok((await picks()) === 1 && json.exportedAt > firstAt, `après rechargement : fichier remplacé directement, sans nouveau choix (${firstAt} → ${json.exportedAt})`);

// 4. Contenu sensiblement réduit : une seule confirmation ; annulée, rien n'est écrit ; confirmée, remplacement
const fake = JSON.stringify({ format: 'flashcards-ena-backup', version: 3, exportedAt: '2026-12-01T10:00:00.000Z', counts: { cards: 500, reviewLog: 900 } });
await page.evaluate(async (t) => {
  const w = await (await (await navigator.storage.getDirectory()).getFileHandle('flashcards-sauvegarde.json')).createWritable();
  await w.write(t);
  await w.close();
}, fake);
await saveButton().click();
await page.getByText(/Remplacer la sauvegarde précédente/).waitFor();
const panel = await page.locator('[role=alertdialog]').innerText();
ok(panel.includes('11 cartes') && panel.includes('1er décembre 2026') && panel.includes('en contenait 500'), `confirmation demandée : ${panel.replace(/\n+/g, ' | ')}`);
await page.screenshot({ path: '/tmp/lotc-confirm.png', fullPage: true });
await page.getByRole('button', { name: 'Annuler' }).click();
s = await waitStatus(/Sauvegarde précédente conservée/);
ok((await fileText('flashcards-sauvegarde.json')) === fake, 'annulée : fichier précédent inchangé');
await saveButton().click();
await page.getByRole('button', { name: 'Remplacer la sauvegarde' }).click();
s = await waitStatus(/Sauvegarde enregistrée le/);
ok(JSON.parse(await fileText('flashcards-sauvegarde.json')).counts.cards === 11, 'confirmée : fichier remplacé');

// 5. Fichier supprimé : emplacement redemandé ; choix annulé : rien n'est annoncé
await page.evaluate(async () => (await navigator.storage.getDirectory()).removeEntry('flashcards-sauvegarde.json'));
await page.evaluate(() => localStorage.setItem('e2e:picker', 'cancel'));
await saveButton().click();
s = await waitStatus(/Sauvegarde annulée/);
ok((await picks()) === 2 && (await fileText('flashcards-sauvegarde.json')) === null, `fichier supprimé puis choix annulé : ${s}`);
await page.evaluate(() => localStorage.removeItem('e2e:picker'));
await saveButton().click();
s = await waitStatus(/Sauvegarde enregistrée le/);
ok((await picks()) === 3 && (await fileText('flashcards-sauvegarde.json')) !== null, `emplacement choisi de nouveau, sauvegarde enregistrée : ${s}`);

// 6. Navigateur sans choix d'emplacement (version 1.3.0) : téléchargement au nom fixe, message en une ligne, aucune explication
await page.evaluate(() => {
  window.showSaveFilePicker = undefined;
});
const [dl] = await Promise.all([page.waitForEvent('download'), saveButton().click()]);
s = await waitStatus(/Sauvegarde téléchargée/);
const dlJson = JSON.parse(readFileSync(await dl.path(), 'utf-8'));
ok(dl.suggestedFilename() === 'flashcards-sauvegarde.json' && dlJson.counts.cards === 11, `téléchargement : ${dl.suggestedFilename()}, ${dlJson.counts.cards} cartes`);
const pageText = await page.locator('main').innerText();
ok(s === 'Sauvegarde téléchargée.' && !/non confirm|ne confirme|https|Emplacement à choisir|Télécharger quand même|réglages du navigateur|vérifiez/i.test(pageText), `annoncé en une ligne, sans explication technique : ${s}`);

// 7. Copie avant restauration : fichier distinct, sauvegarde habituelle intacte, pas d'attestation à cocher
const mainBefore = await fileText('flashcards-sauvegarde.json');
await page.goto(`${BASE}&r=${Date.now()}#/restore`);
await page.setInputFiles('input[type=file]', BACKUP_120);
await page.getByText('2. Contenu de la sauvegarde').waitFor();
await page.getByRole('button', { name: 'Copier mes données actuelles' }).click();
await page.getByText('Copie enregistrée.').waitFor();
ok(JSON.parse(await fileText('flashcards-avant-restauration.json')).counts.cards === 11 && (await fileText('flashcards-sauvegarde.json')) === mainBefore, 'copie dans un fichier distinct, sauvegarde habituelle inchangée');
ok(await page.getByRole('button', { name: 'Remplacer mes données par cette sauvegarde' }).isEnabled(), 'copie confirmée : restauration possible sans case à cocher');

// 8. iPhone simulé : feuille de partage
await page.evaluate(() => localStorage.setItem('e2e:iphone', '1'));
await page.addInitScript(() => {
  if (localStorage.getItem('e2e:iphone') !== '1') return;
  Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1' });
  window.showSaveFilePicker = undefined;
  window.__shared = [];
  navigator.canShare = (d) => Array.isArray(d?.files);
  navigator.share = async (d) => {
    const f = d.files[0];
    window.__shared.push({ name: f.name, type: f.type, text: await f.text(), title: d.title, textField: d.text });
    if (localStorage.getItem('e2e:share') === 'cancel') throw new DOMException('partage annulé', 'AbortError');
  };
});
await page.reload();
await openBackupPage();
await saveButton().click();
s = await waitStatus(/Sauvegarde enregistrée le/);
const shared = await page.evaluate(() => window.__shared);
ok(shared.length === 1 && shared[0].name === 'flashcards-sauvegarde.json' && shared[0].type === 'application/json' && !shared[0].title && !shared[0].textField, `iPhone : fichier seul partagé, nom fixe (${shared[0]?.name})`);
ok(JSON.parse(shared[0].text).counts.cards === 11, 'iPhone : contenu complet');
await page.evaluate(() => localStorage.setItem('e2e:share', 'cancel'));
await saveButton().click();
s = await waitStatus(/Sauvegarde annulée/);
ok(true, `iPhone : partage annulé annoncé sans succès : ${s}`);

// 8 bis. Lot D : copie avant restauration partagée (iPhone) : la case « J'ai vérifié… » reste demandée
await page.evaluate(() => localStorage.removeItem('e2e:share'));
await page.goto(`${BASE}&r=${Date.now()}#/restore`);
await page.setInputFiles('input[type=file]', BACKUP_120);
await page.getByText('2. Contenu de la sauvegarde').waitFor();
await page.getByRole('button', { name: 'Copier mes données actuelles' }).click();
await page.getByText('Copie transmise.').waitFor();
const restoreBtn = page.getByRole('button', { name: 'Remplacer mes données par cette sauvegarde' });
const boxVisible = await page.getByText(/J'ai vérifié que le fichier de sauvegarde/).isVisible();
const disabledBefore = await restoreBtn.isDisabled();
await page.getByText(/J'ai vérifié que le fichier de sauvegarde/).click();
ok(boxVisible && disabledBefore && (await restoreBtn.isEnabled()), 'copie partagée (iPhone) : la case de confirmation reste demandée avant de restaurer');

// 9. Accueil : rappel de sauvegarde absent après une sauvegarde récente
await page.goto(BASE + '#/');
await page.waitForTimeout(800);
ok(!(await page.locator('main').innerText()).includes('Aucune sauvegarde de vos données'), 'accueil : pas de rappel après une sauvegarde récente');

// 10. Lot D : rappel de l'accueil après une simple tentative ancienne (téléchargement non confirmé)
await page.evaluate(() => new Promise((res) => {
  const at = new Date(Date.now() - 10 * 86_400_000).toISOString();
  const r = indexedDB.open('flashcards-ena');
  r.onsuccess = () => {
    const tx = r.result.transaction('settings', 'readwrite');
    tx.objectStore('settings').put({ key: 'lastBackup', value: { at, how: 'download', confirmed: false, cards: 11, reviewLog: 32 } });
    tx.objectStore('settings').put({ key: 'lastBackupAt', value: at });
    tx.oncomplete = () => { r.result.close(); res(); };
  };
}));
await page.goto(`${BASE}&r=${Date.now()}#/`);
await page.waitForTimeout(800);
const homeText = await page.locator('main').innerText();
ok(/Dernière sauvegarde il y a 10 jours\./.test(homeText) && !/confirm/i.test(homeText) && (homeText.match(/sauvegarde/gi) ?? []).length <= 3, 'accueil : un seul rappel, sans mention technique');

ok(errors.length === 0, `aucune erreur JavaScript (${errors.join(' ; ')})`);
await ctx.close();
const failed = checks.filter(([c]) => !c);
console.log(`\n${checks.length - failed.length}/${checks.length} vérifications réussies`);
process.exit(failed.length ? 1 : 0);
