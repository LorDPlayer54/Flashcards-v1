// Retours d'essai du 7 décembre : contrôles ciblés (sélection des erreurs après rechargement…)
import { chromium } from 'playwright-core';
import { execSync } from 'node:child_process';
execSync('rm -rf /tmp/pw-ret');
const DEMO = process.env.DEMO ?? '/tmp/lotd-demo.json'; // sauvegarde de démonstration fictive
const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/app/index.html?v=ret';
const ctx = await chromium.launchPersistentContext('/tmp/pw-ret', { executablePath: '/usr/bin/google-chrome', headless: true, serviceWorkers: 'block', viewport: { width: 390, height: 844 }, locale: 'fr-FR', timezoneId: 'Africa/Abidjan' });
const page = ctx.pages()[0];
const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('dialog', (d) => d.accept());
const checks = []; const ok = (c, l) => { checks.push(!!c); console.log(c ? 'OK     ' : 'ÉCHEC  ', l); };
await page.goto(BASE);
await page.getByText('Combien de temps voulez-vous réviser par jour ?').waitFor();
await page.getByRole('button', { name: /^30 min/ }).click(); await page.getByRole('button', { name: /Valider/ }).click();
await page.goto(BASE + '&r=1#/restore'); await page.waitForTimeout(600);
await page.setInputFiles('input[type=file]', DEMO);
await page.getByText('2. Contenu de la sauvegarde').waitFor();
await page.getByRole('button', { name: 'Remplacer mes données par cette sauvegarde' }).click();
await page.waitForTimeout(2500);
await page.getByText('Combien de temps voulez-vous réviser par jour ?').waitFor({ timeout: 6000 }).catch(() => undefined);
if (await page.getByText('Combien de temps voulez-vous réviser par jour ?').isVisible()) { await page.getByRole('button', { name: /^30 min/ }).click(); await page.getByRole('button', { name: /Valider/ }).click(); }
// Test libre : QCM, première réponse fausse, puis Terminer
await page.goto(BASE + '&r=2#/test/setup?n=root'); await page.waitForTimeout(700);
await page.click('.segmented[aria-label="Type de questions"] button:text-is("QCM")');
const sw = page.getByRole('switch', { name: 'Activer le chronomètre' });
if ((await sw.getAttribute('aria-checked')) === 'true') await sw.click();
await page.click('.action-bar button'); await page.waitForSelector('.run-bar'); await page.waitForTimeout(400);
// Une réponse fausse au moins (l'ordre des propositions peut varier) : on répond jusqu'à une erreur
for (let k = 0; k < 6; k++) {
  await page.locator('.options .option').last().click(); await page.getByRole('button', { name: /^Valider/ }).click(); await page.waitForTimeout(300);
  if (await page.locator('.option.wrong').count()) break;
  const next = page.getByRole('button', { name: /^Suivant/ });
  if (!(await next.count())) break;
  await next.click(); await page.waitForTimeout(300);
}
await page.getByRole('button', { name: 'Terminer' }).click(); await page.waitForSelector('.sum-hero'); await page.waitForTimeout(400);
const retry = page.getByRole('button', { name: /Refaire les erreurs|S'entraîner sur les erreurs/ }).first();
ok(await retry.count(), 'bilan : bouton pour retravailler les erreurs');
await retry.click(); await page.waitForTimeout(700);
const label = async () => (await page.locator('main').innerText()).replace(/\n/g, ' ');
ok(/cartes? disponibles?/.test(await label()), 'sélection des erreurs affichée');
await page.reload(); await page.waitForTimeout(1200);
ok(/cartes? disponibles?/.test(await label()) && !/plus disponible|expiré/.test(await label()), 'après rechargement : sélection conservée');
await page.evaluate(() => sessionStorage.clear()); await page.reload(); await page.waitForTimeout(1500);
ok(/cartes? disponibles?/.test(await label()), 'stockage de l’onglet effacé : sélection recalculée depuis le bilan');
await page.goto(BASE + '&r=3#/test/setup?from=selection'); await page.evaluate(() => sessionStorage.clear()); await page.reload(); await page.waitForTimeout(1200);
const t = await label();
ok(/plus disponible/.test(t) && (await page.getByRole('link', { name: 'Préparer un test libre' }).count()) === 1, 'sans aucune trace : écran de secours avec actions');
ok(errors.length === 0, `aucune erreur (${errors.join(' | ')})`);
console.log(`${checks.filter(Boolean).length}/${checks.length}`);
await ctx.close();
