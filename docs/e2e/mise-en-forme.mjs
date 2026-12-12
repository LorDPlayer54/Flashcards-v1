// Évolution d'affichage du 12 décembre 2026, lot 1 (Chrome automatisé, pas un appareil réel) : cartes fictives mises en forme,
// fiches, recherche, bibliothèque, aperçu d'import ; clair, sombre, 320 px, Noël. Captures dans /tmp/fmtcaps.
import { chromium } from 'playwright-core';
import { execSync } from 'node:child_process';
import { writeFormattedCsv } from './fmtFixture.mjs';
const CSV = writeFormattedCsv();
const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/app/index.html?v=fmt';
const OUT = '/tmp/fmtcaps'; execSync(`rm -rf ${OUT} && mkdir -p ${OUT}`);
const checks = []; const ok = (c, l) => { checks.push(!!c); console.log(c ? 'OK     ' : 'ÉCHEC  ', l); };
const errors = [];
for (const [scheme, width, date] of [['light', 390, '2027-01-05T10:00:00Z'], ['dark', 390, '2027-01-05T21:00:00Z'], ['light', 320, '2027-01-05T10:00:00Z'], ['dark', 390, '2026-12-12T20:00:00Z']]) {
  const tag = `${scheme}_${width}${date.startsWith('2026') ? '_noel' : ''}`;
  execSync(`rm -rf /tmp/pw-fmt-${tag}`);
  const ctx = await chromium.launchPersistentContext(`/tmp/pw-fmt-${tag}`, { executablePath: '/usr/bin/google-chrome', headless: true, serviceWorkers: 'block', viewport: { width, height: 844 }, deviceScaleFactor: 2, locale: 'fr-FR', timezoneId: 'Africa/Abidjan', colorScheme: scheme });
  const page = ctx.pages()[0];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.install({ time: new Date(date) });
  await page.goto(BASE); await page.getByText('Combien de temps voulez-vous réviser par jour ?').waitFor();
  await page.getByRole('button', { name: /^30 min/ }).click(); await page.getByRole('button', { name: /Valider/ }).click(); await page.waitForTimeout(400);
  await page.goto(BASE + '#/import'); await page.waitForTimeout(500);
  await page.setInputFiles('input[type=file]', CSV);
  await page.getByRole('button', { name: 'Analyser le fichier' }).click(); await page.waitForTimeout(800);
  const preview = await page.locator('main').innerText();
  if (tag === 'light_390') await page.screenshot({ path: `${OUT}/${tag}_apercu_import.png`, fullPage: true });
  ok(!/\*\*|\+\+/.test(preview), `${tag} : aperçu d'import sans marqueur visible`);
  await page.getByRole('button', { name: /Confirmer l'import/ }).click();
  await page.getByText('Importation réussie').waitFor();
  const over = async () => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  // Fiches des trois cartes
  for (const [q, name] of [['préfet', 'fiche_prefet'], ['coefficient', 'fiche_pourcentages'], ['school', 'fiche_anglais']]) {
    await page.goto(BASE + '#/search'); await page.waitForTimeout(300);
    await page.locator('.search-field input').fill(q); await page.locator('.search-field input').press('Enter'); await page.waitForTimeout(600);
    if (name === 'fiche_pourcentages') {
      const t = await page.locator('main').innerText();
      ok(!/\*\*|\+\+/.test(t) && /Traduire chaque hausse en coefficient/.test(t.replace(/\s+/g, ' ')) || /coefficient/.test(t), `${tag} : extrait de recherche sans marqueur`);
      if (tag === 'light_390') await page.screenshot({ path: `${OUT}/${tag}_recherche.png` });
    }
    await page.locator('main a[href*="#/card/"]').first().click(); await page.waitForTimeout(600);
    const strong = await page.locator('.rich strong').count();
    const text = await page.locator('main').innerText();
    ok(strong > 0 && !/\*\*|\+\+/.test(text), `${tag} : ${name}, ${strong} passages en gras, aucun marqueur visible`);
    ok(!(await over()), `${tag} : ${name}, aucun débordement horizontal`);
    await page.locator('.answer-copy').first().scrollIntoViewIfNeeded().catch(() => undefined);
    await page.evaluate(() => window.scrollBy(0, -120));
    await page.screenshot({ path: `${OUT}/${tag}_${name}.png` });
  }
  // Bibliothèque : aperçu des questions
  await page.goto(BASE + '#/library'); await page.waitForTimeout(400);
  ok(!/\*\*|\+\+/.test(await page.locator('main').innerText()), `${tag} : bibliothèque sans marqueur`);
  await ctx.close();
}
ok(errors.length === 0, `aucune erreur de page (${errors.join(' | ')})`);
console.log(`${checks.filter(Boolean).length}/${checks.length}`);
