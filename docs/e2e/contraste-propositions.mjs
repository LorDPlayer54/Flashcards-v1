// Contraste du texte des propositions de QCM (fiche, test, réponse) selon la saison et le mode (Chrome automatisé).
// 12 décembre 2026 : défaut trouvé sur la fiche d'une carte QCM, Noël de nuit (1,08:1). P = dossier servi (app par défaut).
import { chromium } from 'playwright-core';
import { execSync } from 'node:child_process';
import { writeFormattedCsv } from './fmtFixture.mjs';
const CSV = writeFormattedCsv();
const P = process.env.P ?? 'app';
const BASE = `http://127.0.0.1:8765/${P}/index.html?v=c`;
const lum = (c) => { const m = c.match(/[\d.]+/g).map(Number); const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]); };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
let worst = 99; const rows = [];
for (const [season, date] of [['défaut', '2027-01-05T10:00:00Z'], ['Noël', '2026-12-12T20:00:00Z'], ['Réveillon', '2026-12-30T20:00:00Z']]) for (const scheme of ['light', 'dark']) {
  const prof = `/tmp/pw-ct-${P}-${date.slice(0, 10)}-${scheme}`; execSync(`rm -rf '${prof}'`);
  const ctx = await chromium.launchPersistentContext(prof, { executablePath: '/usr/bin/google-chrome', headless: true, serviceWorkers: 'block', viewport: { width: 390, height: 844 }, locale: 'fr-FR', colorScheme: scheme });
  const page = ctx.pages()[0];
  await page.clock.install({ time: new Date(date) });
  await page.goto(BASE); await page.getByText('Combien de temps').waitFor();
  await page.getByRole('button', { name: /^30 min/ }).click(); await page.getByRole('button', { name: /Valider/ }).click(); await page.waitForTimeout(300);
  await page.goto(BASE + '#/import'); await page.waitForTimeout(400);
  await page.setInputFiles('input[type=file]', CSV);
  await page.getByRole('button', { name: 'Analyser le fichier' }).click(); await page.waitForTimeout(600);
  await page.getByRole('button', { name: /Confirmer l'import/ }).click(); await page.getByText('Importation réussie').waitFor();
  const measure = async (where) => {
    const r = await page.evaluate(() => {
      const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const b = getComputedStyle(e).backgroundColor; if (b && !/rgba\(0, 0, 0, 0\)|transparent/.test(b)) return b; } return 'rgb(255,255,255)'; };
      return [...document.querySelectorAll('.option')].map((o) => { const t = o.querySelector('.rich') ?? o; return { fg: getComputedStyle(t).color, bg: bgOf(o) }; });
    });
    for (const x of r) { const v = ratio(x.fg, x.bg); worst = Math.min(worst, v); rows.push(`${season.padEnd(9)} ${scheme.padEnd(5)} ${where.padEnd(10)} ${v.toFixed(2)}  ${x.fg} sur ${x.bg}`); }
  };
  // Fiche
  await page.goto(BASE + '#/search'); await page.locator('.search-field input').fill('préfet'); await page.locator('.search-field input').press('Enter'); await page.waitForTimeout(500);
  await page.locator('main a[href*="#/card/"]').first().click(); await page.waitForTimeout(600);
  await measure('fiche');
  // Test libre sur la carte
  await page.goto(BASE + '#/search'); await page.locator('.search-field input').fill('préfet'); await page.locator('.search-field input').press('Enter'); await page.waitForTimeout(500);
  await page.getByRole('button', { name: /Préparer un test/ }).click(); await page.waitForTimeout(600);
  await page.locator('.action-bar button, .action-bar a').last().click(); await page.waitForTimeout(800);
  await measure('test');
  await page.locator('.option').first().click(); await page.waitForTimeout(200);
  const v = page.getByRole('button', { name: /^Valider/ }); if (await v.count()) { await v.first().click(); await page.waitForTimeout(500); }
  await measure('réponse');
  await ctx.close();
}
const uniq = [...new Set(rows.map((r) => r.replace(/\s+\d\.\d\d\s+rgb.*$/, '') + ' ' + r.match(/ (\d+\.\d\d) /)[1]))];
console.log(rows.filter((r, i, a) => a.findIndex((q) => q.slice(0, 26) === r.slice(0, 26)) === i || parseFloat(r.slice(27)) < 4.5).join('\n'));
console.log('contraste minimal', worst.toFixed(2));
process.exit(worst >= 4.5 ? 0 : 1);
