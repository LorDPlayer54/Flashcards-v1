// Plus › Créer des cartes avec une IA (12 décembre 2026, demande d'Al) : accès, copie du texte, repli si la copie est refusée,
// puis import de l'exemple tel qu'il a été copié. Captures dans OUT (WIDTH, SCHEME, DATE) ; contrôles OK / ÉCHEC (Chrome automatisé).
import { chromium } from 'playwright-core';
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const ORIGIN = 'http://127.0.0.1:8765';
const BASE = process.env.BASE ?? `${ORIGIN}/app/index.html?v=ia`;
const OUT = process.env.OUT ?? '/tmp/ia-out'; const TAG = process.env.TAG ?? 'ia';
const W = Number(process.env.WIDTH ?? 390); const CHECKS = process.env.CHECKS !== '0';
// DATE : date simulée (2027 : thème par défaut ; 2026-12-01 au 29 : Noël ; 30 et 31 : Réveillon)
const DATE = process.env.DATE ?? '2027-01-05T10:00:00Z';
execSync(`mkdir -p ${OUT} /tmp/ia && rm -rf /tmp/pw-ia-${TAG}`);
const ctx = await chromium.launchPersistentContext(`/tmp/pw-ia-${TAG}`, { executablePath: '/usr/bin/google-chrome', headless: true, serviceWorkers: 'block', viewport: { width: W, height: 844 }, deviceScaleFactor: 2, locale: 'fr-FR', timezoneId: 'Africa/Abidjan', colorScheme: process.env.SCHEME ?? 'light' });
await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: ORIGIN });
const page = ctx.pages()[0];
await page.clock.install({ time: new Date(DATE) });
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
let fails = 0;
const check = (ok, label) => { if (!CHECKS) return; console.log(`${ok ? 'OK    ' : 'ÉCHEC '}  ${label}`); if (!ok) fails++; };
const shot = (n, full = true) => page.screenshot({ path: `${OUT}/${TAG}_${n}.png`, fullPage: full });
const lum = (c) => { const m = c.match(/[\d.]+/g).map(Number); const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]); };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const contrast = async (selectors) => {
  const r = await page.evaluate((sels) => {
    // Fond : couleurs du dégradé s'il y en a un (boutons des thèmes de saison), sinon première couleur de fond non transparente
    const bgOf = (el) => {
      for (let e = el; e; e = e.parentElement) {
        const cs = getComputedStyle(e);
        if (/gradient/.test(cs.backgroundImage)) return cs.backgroundImage.match(/rgba?\([^)]*\)/g) ?? [];
        if (cs.backgroundColor && !/rgba\(0, 0, 0, 0\)|transparent/.test(cs.backgroundColor)) return [cs.backgroundColor];
      }
      return ['rgb(255, 255, 255)'];
    };
    return sels.flatMap((s) => [...document.querySelectorAll(s)].filter((e) => e.offsetParent && !e.disabled).map((e) => ({ s, fg: getComputedStyle(e).color, bgs: bgOf(e) })));
  }, selectors);
  let worst = { v: 99 };
  for (const x of r) for (const bg of x.bgs) { const v = ratio(x.fg, bg); if (v < worst.v) worst = { v, s: x.s, fg: x.fg, bg }; }
  return worst;
};
const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

await page.goto(BASE); await page.getByText('Combien de temps voulez-vous réviser par jour ?').waitFor();
await page.getByRole('button', { name: /^30 min/ }).click(); await page.getByRole('button', { name: /^Valider/ }).click(); await page.waitForTimeout(400);

// Accès 1 : Plus › Gestion des cartes
await page.goto(BASE + '&r=1#/more'); await page.waitForTimeout(600);
const rows = await page.locator('.setting-row .setting-title').allInnerTexts();
const i = rows.indexOf('Créer des cartes avec une IA');
check(i > 0 && rows[i - 1] === 'Importer un CSV', `Plus › Gestion des cartes : ligne après « Importer un CSV » (${rows.slice(i - 1, i + 2).join(' · ')})`);
await page.locator('.setting-row', { hasText: 'Créer des cartes avec une IA' }).scrollIntoViewIfNeeded();
await shot('1_plus', false);
// Accès 2 : Plus › Importer un CSV
await page.goto(BASE + '&r=2#/more?p=import'); await page.waitForTimeout(600);
await shot('2_importer_un_csv', false);
await page.locator('a.compact-picker', { hasText: 'Créer des cartes avec une IA' }).click(); await page.waitForTimeout(400);
check((await page.evaluate(() => location.hash)) === '#/more?p=ai', 'Plus › Importer un CSV : lien vers la page');

const pre = page.locator('#ai-prompt');
const steps = await page.locator('.ai-steps strong').allInnerTexts();
check(JSON.stringify(steps) === JSON.stringify(['Copiez le texte', "Collez-le dans l'IA de votre choix", 'Importez le fichier obtenu']), `trois étapes : ${steps.join(' · ')}`);
check(!(await pre.isVisible()), 'texte replié à l’ouverture');
check(await noOverflow(), 'aucun débordement horizontal');
await shot('3_page');
let ct = await contrast(['.ai-steps strong', '.ai-steps li > span > span', '.panel .help', '.ai-actions .btn', '.disclosure-title', '.disclosure-sub', '.panel-title']);
check(ct.v >= 4.5, `contraste minimal (page) : ${ct.v.toFixed(2)}:1 (${ct.s})`);

await page.getByRole('button', { name: 'Copier le texte' }).click(); await page.waitForTimeout(300);
const status = await page.locator('.panel .help[role="status"]').innerText();
const copied = await page.evaluate(() => navigator.clipboard.readText());
const shown = await pre.evaluate((e) => e.textContent);
check(status === 'Texte copié.', `confirmation : « ${status} »`);
check(copied === shown && copied.startsWith('Tu vas créer des flashcards') && copied.trimEnd().endsWith('Documents joints :'), `texte copié identique au texte affiché (${copied.length} caractères)`);
await page.getByRole('button', { name: /Le texte pour l'IA/ }).click(); await page.waitForTimeout(200);
check(await pre.isVisible(), 'texte déplié');
check(await noOverflow(), 'texte déplié : aucun débordement horizontal');
await shot('4_texte_deplie', false);
ct = await contrast(['.ai-prompt']);
check(ct.v >= 4.5, `contraste minimal (texte) : ${ct.v.toFixed(2)}:1`);

// Copie refusée par le navigateur : le texte s'affiche sélectionné
await page.goto(BASE + '&r=3#/more?p=ai'); await page.waitForTimeout(500);
await page.evaluate(() => {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.reject(new Error('refus')) }, configurable: true });
  document.execCommand = () => false;
});
await page.getByRole('button', { name: 'Copier le texte' }).click(); await page.waitForTimeout(400);
const fallback = await page.locator('.panel .help[role="status"]').innerText();
const selected = await page.evaluate(() => window.getSelection()?.toString().length ?? 0);
check(/Copie impossible/.test(fallback) && (await pre.isVisible()) && selected >= shown.length - 5, `copie refusée : texte affiché et sélectionné (${selected} caractères) ; « ${fallback} »`);

// L'exemple copié, enregistré tel quel, s'importe dans l'application
const example = copied.split('EXEMPLE DE FICHIER (deux cartes : une question ouverte, un QCM)\n')[1].split('\n\nMA DEMANDE')[0];
writeFileSync('/tmp/ia/Exemple.csv', example + '\n');
await page.goto(BASE + '&r=4#/more?p=ai'); await page.waitForTimeout(400);
await page.getByRole('link', { name: 'Importer le fichier' }).click(); await page.waitForTimeout(400);
await page.setInputFiles('input[type=file]', '/tmp/ia/Exemple.csv');
await page.getByRole('button', { name: 'Analyser le fichier' }).click(); await page.waitForTimeout(700);
await page.getByRole('button', { name: /Confirmer l'import/ }).click(); await page.getByText('Importation réussie').waitFor({ timeout: 15000 });
const cards = await page.evaluate(async () => {
  const d = await new Promise((res, rej) => { const r = indexedDB.open('flashcards-ena'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const all = await new Promise((res) => { const q = d.transaction('cards').objectStore('cards').getAll(); q.onsuccess = () => res(q.result); }); d.close();
  return all.map((c) => `${c.externalId}:${c.formatQuestion}:${c.correctOptionId ?? ''}:${c.matiere}`).sort();
});
check(JSON.stringify(cards) === JSON.stringify(['CALC-0001:mcq:B:Calcul', 'GEO-0001:open::Géographie']), `exemple copié puis importé : ${cards.join(', ')}`);
check(errors.length === 0, `aucune erreur de page${errors.length ? ` : ${errors.join(' | ')}` : ''}`);
await ctx.close();
if (CHECKS) { console.log(fails ? `${fails} échec(s)` : 'Tous les contrôles sont réussis'); process.exit(fails ? 1 : 0); }
