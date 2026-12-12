// Retours d'essai du 7 décembre : destinations du bouton Retour, chevrons, outils de la bibliothèque, import groupé.
import { chromium } from 'playwright-core';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { writeFileSync } from 'node:fs';
execSync('rm -rf /tmp/pw-ret2');
const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/app/index.html?v=ret2';
const OUT = process.env.OUT ?? '/tmp/ret2';
execSync(`mkdir -p ${OUT}`);
// Prérequis : npm run fixtures (anglais_fictif.csv, economie_fictif.csv) ; sauvegarde de démonstration fictive DEMO
const FIX = process.env.FIX ?? fileURLToPath(new URL('../../fixtures', import.meta.url));
const DEMO = process.env.DEMO ?? '/tmp/lotd-demo.json';
execSync('mkdir -p /tmp/batch');
writeFileSync('/tmp/batch/colonnes_inconnues.csv', 'Intitulé,Contenu\nx,y\n');
const ctx = await chromium.launchPersistentContext('/tmp/pw-ret2', { executablePath: '/usr/bin/google-chrome', headless: true, serviceWorkers: 'block', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'fr-FR', timezoneId: 'Africa/Abidjan' });
const page = ctx.pages()[0];
const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('dialog', (d) => d.accept());
const checks = []; const ok = (c, l) => { checks.push(!!c); console.log(c ? 'OK     ' : 'ÉCHEC  ', l); };
const hash = () => page.evaluate(() => location.hash);
const text = async () => (await page.locator('main').innerText()).replace(/\n/g, ' ');
const daily = async () => {
  if (await page.getByText('Combien de temps voulez-vous réviser par jour ?').isVisible().catch(() => false)) {
    await page.getByRole('button', { name: /^30 min/ }).click(); await page.getByRole('button', { name: /Valider/ }).click(); await page.waitForTimeout(300);
  }
};
await page.goto(BASE);
await page.getByText('Combien de temps voulez-vous réviser par jour ?').waitFor();
await daily();
await page.goto(BASE + '&r=1#/restore'); await page.waitForTimeout(600);
await page.setInputFiles('input[type=file]', DEMO);
await page.getByText('2. Contenu de la sauvegarde').waitFor();
await page.getByRole('button', { name: 'Remplacer mes données par cette sauvegarde' }).click();
await page.waitForTimeout(2500);
await page.getByText('Combien de temps voulez-vous réviser par jour ?').waitFor({ timeout: 6000 }).catch(() => undefined);
await daily();

// ---- A. Bouton Retour : visibilité et destination ----
const fromMore = async (row, label, leave = 'back') => {
  await page.goto(BASE + '&r=a#/more'); await page.waitForTimeout(500);
  await page.locator('a.setting-row, a').filter({ hasText: row }).first().click(); await page.waitForTimeout(500);
  const back = page.locator('.back-link').first();
  const lbl = (await back.innerText()).trim();
  if (leave === 'back') await back.click(); else await page.getByRole('button', { name: leave }).last().click();
  await page.waitForTimeout(500);
  ok((await hash()) === '#/more' && lbl === label, `Plus › ${row} : Retour « ${lbl} » ramène à ${await hash()}`);
};
await fromMore('Mon programme étudié', 'Plus');
await fromMore('Créer ou modifier des cartes', 'Plus');
await fromMore('Gérer les libellés', 'Plus');
await fromMore('Guide', 'Plus');
await fromMore('Restaurer une sauvegarde', 'Plus');
await page.goto(BASE + '&r=a#/more?p=import'); await page.waitForTimeout(400);
await page.locator('a.compact-picker', { hasText: 'Fichiers CSV' }).click(); await page.waitForTimeout(400);
let lbl = (await page.locator('.back-link').first().innerText()).trim();
await page.locator('.back-link').first().click(); await page.waitForTimeout(400);
ok((await hash()) === '#/more?p=import' && lbl === 'Plus', `Plus › Importer › choisir les fichiers : Retour « ${lbl} » ramène à ${await hash()}`);
await page.goto(BASE + '&r=a#/library'); await page.waitForTimeout(500);
await page.locator('.search-field input').fill('inflation'); await page.locator('.search-field input').press('Enter'); await page.waitForTimeout(500);
lbl = (await page.locator('.back-link').first().innerText()).trim();
await page.locator('.back-link').first().click(); await page.waitForTimeout(400);
ok((await hash()).startsWith('#/library') && lbl === 'Bibliothèque', `Bibliothèque › Recherche : Retour « ${lbl} » ramène à ${await hash()}`);
await page.goto(BASE + '&r=a#/labels'); await page.waitForTimeout(500);
const pill = await page.locator('.back-link').first().evaluate((el) => { const s = getComputedStyle(el); const r = el.getBoundingClientRect(); return { h: r.height, w: r.width, bw: parseFloat(s.borderTopWidth), radius: s.borderTopLeftRadius, bg: s.backgroundColor }; });
ok(pill.h >= 40 && pill.bw >= 1 && pill.bg !== 'rgba(0, 0, 0, 0)', `bouton Retour délimité (${JSON.stringify(pill)})`);
await page.screenshot({ path: `${OUT}/retour_libelles.png`, clip: { x: 0, y: 0, width: 390, height: 200 } });

// ---- B. Chevrons de dépliage ----
for (const [route, name] of [['#/program', 'programme'], ['#/stats', 'statistiques']]) {
  await page.goto(BASE + '&r=b' + route); await page.waitForTimeout(700);
  const n = await page.locator('.disclosure-chev').count();
  const old = /[˅˄⌄]/.test(await text());
  ok(n > 0 && !old, `${name} : ${n} chevrons stylisés, aucun « ˅ » texte`);
  await page.screenshot({ path: `${OUT}/chevrons_${name}.png`, fullPage: false });
}

// ---- C. Outils de la bibliothèque ----
await page.goto(BASE + '&r=c#/library'); await page.waitForTimeout(600);
const tiles = await page.locator('.action-tiles .action-tile').evaluateAll((els) => els.map((e) => ({ t: e.innerText.replace(/\n/g, ' '), h: e.getBoundingClientRect().height })));
ok(tiles.length >= 3 && tiles.every((t) => t.h >= 48), `bibliothèque : ${tiles.length} tuiles d'action (${tiles.map((t) => t.t).join(' | ')})`);
ok((await page.getByRole('button', { name: /Plus d'actions/ }).count()) === 0, 'bibliothèque : plus de menu « Plus d’actions » replié');

// ---- D. Import de plusieurs fichiers en une fois ----
const nCols = async () => page.evaluate(async () => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('flashcards-ena'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  return new Promise((res) => { const q = db.transaction('collections').objectStore('collections').getAll(); q.onsuccess = () => { db.close(); res(q.result.map((c) => `${c.name}:${c.sourceFiles.join('+')}`)); }; });
});
const before = await nCols();
await page.goto(BASE + '&r=d#/import'); await page.waitForTimeout(500);
await page.setInputFiles('input[type=file]', [`${FIX}/anglais_fictif.csv`, `${FIX}/economie_fictif.csv`, '/tmp/batch/colonnes_inconnues.csv']);
await page.getByText(/fichiers analysés/).waitFor({ timeout: 15000 });
await page.waitForTimeout(300);
// 12 décembre 2026 : la collection de chaque fichier est une liste de choix (option sélectionnée lue dans dest)
const rowsOf = () => page.locator('.batch-file').evaluateAll((els) => els.map((e) => ({ name: e.querySelector('.batch-name')?.textContent, tag: e.querySelector('.batch-tag')?.textContent, dest: e.querySelector('.batch-dest select')?.selectedOptions[0]?.textContent ?? '', body: [...e.querySelectorAll('.batch-head, p')].map((p) => p.innerText).join(' ').replace(/\n/g, ' ') })));
const rows = await rowsOf();
console.log(rows.map((r) => `   ${r.tag} · ${r.dest} · ${r.body}`).join('\n'));
await page.screenshot({ path: `${OUT}/import_groupe_analyse.png`, fullPage: true });
const ang = rows.find((r) => r.name === 'anglais_fictif.csv');
const eco = rows.find((r) => r.name === 'economie_fictif.csv');
const bad = rows.find((r) => r.name === 'colonnes_inconnues.csv');
ok(ang?.tag === 'Prêt' && ang.dest === 'Nouvelle collection « anglais fictif »', 'anglais : prêt, nouvelle collection');
ok(eco?.dest === 'Mettre à jour « Économie (fictif) »', `économie (déjà importé) : mise à jour de sa collection (${eco?.tag})`);
ok(bad?.tag === 'À vérifier' && /Colonnes à vérifier/.test(bad.body), 'fichier aux colonnes inconnues : à vérifier');
const btn = page.locator('.action-bar button');
const btnText = await btn.innerText();
ok(/^Importer (les \d fichiers|le fichier) \(/.test(btnText), `bouton unique : « ${btnText} »`);
await btn.click();
await page.getByText(/Importation (réussie|terminée)/).waitFor({ timeout: 30000 });
await page.waitForTimeout(400);
await page.screenshot({ path: `${OUT}/import_groupe_resultat.png`, fullPage: true });
const after = await nCols();
ok(after.length === before.length + 1 && after.some((c) => c.startsWith('anglais fictif:anglais_fictif.csv')), `une seule collection créée (${after.length - before.length}), pas de doublon pour l'économie`);
const restBtn = page.getByRole('button', { name: /Vérifier le fichier restant|Vérifier les \d+ fichiers restants/ });
ok(await restBtn.count(), 'résultat : reprise des fichiers restants proposée');
await restBtn.click(); await page.waitForTimeout(400);
ok(/colonnes_inconnues\.csv/.test(await text()) && (await page.getByText('Correspondance des colonnes').count()) === 1, 'parcours détaillé ouvert sur le fichier restant');
await page.locator('.back-link').first().click(); await page.waitForTimeout(300);
ok(/Importation (réussie|terminée)/i.test(await text()), 'Retour depuis le parcours détaillé : revient au résultat');
await page.getByRole('button', { name: "Importer d'autres fichiers" }).click(); await page.waitForTimeout(300);
await page.setInputFiles('input[type=file]', [`${FIX}/anglais_fictif.csv`, `${FIX}/mini_reference_fictif.csv`]);
await page.getByText(/fichiers analysés/).waitFor({ timeout: 15000 }); await page.waitForTimeout(300);
const again = await rowsOf();
console.log(again.map((r) => `   ${r.tag} · ${r.dest} · ${r.body}`).join('\n'));
const ang2 = again.find((r) => r.name === 'anglais_fictif.csv');
ok(ang2?.tag === 'Rien à importer' && ang2.dest === 'Mettre à jour « anglais fictif »', 'réimport : anglais reconnu, rien à importer');
// Parcours fichier par fichier depuis l'import groupé, puis Retour vers l'import groupé
await page.getByRole('button', { name: 'Vérifier fichier par fichier' }).click(); await page.waitForTimeout(300);
const radio = await page.locator('input[name=target]:checked').evaluate((el) => el.closest('label').innerText);
ok(/Mettre à jour une collection existante/.test(radio), `parcours détaillé : destination proposée « ${radio.trim()} »`);
await page.locator('.back-link').first().click(); await page.waitForTimeout(300);
ok((await page.getByText(/fichiers analysés/).count()) === 1, 'Retour : revient à l’import groupé');
// Thème sombre et 320 px
await page.setViewportSize({ width: 320, height: 760 });
await page.emulateMedia({ colorScheme: 'dark' });
await page.waitForTimeout(300);
await page.screenshot({ path: `${OUT}/import_groupe_320_sombre.png`, fullPage: true });
const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
ok(!overflow, 'import groupé à 320 px : aucun débordement horizontal');
ok(errors.length === 0, `aucune erreur (${errors.join(' | ')})`);
console.log(`${checks.filter(Boolean).length}/${checks.length}`);
await ctx.close();
