// 1.3.2, lot 2 (Chrome automatisé, pas un appareil réel) : cartes fictives à figures (exemple de la spécification 2.7,
// figures piégées, figure large et formule large). Recette F01 à F05 et F07 simulée : fiche, test libre et correction,
// bilan, bibliothèque, recherche, aperçu d'import, figure piégée, formule en aperçu, hors connexion ; clair, sombre, 320 px, Noël, Réveillon.
// Prérequis : application construite servie à BASE, Chrome (CHROME). Captures dans /tmp/figcaps.
import { chromium } from 'playwright-core';
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';

const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/app/index.html?v=fig';
const CHROME = process.env.CHROME ?? '/usr/bin/google-chrome';
const OUT = '/tmp/figcaps'; execSync(`rm -rf ${OUT} && mkdir -p ${OUT}`);
const checks = []; const ok = (c, l) => { checks.push(!!c); console.log(c ? 'OK     ' : 'ÉCHEC  ', l); };

// ---------- Cartes fictives ----------
const S = "stroke='currentColor' stroke-width='3'";
const GRID = `<svg viewBox='0 0 300 300' role='img' aria-label='grille de 3 sur 3, case en bas à droite manquante'><rect x='1.5' y='1.5' width='297' height='297' fill='none' ${S}/><line x1='100' y1='0' x2='100' y2='300' stroke='currentColor' stroke-width='2'/><line x1='200' y1='0' x2='200' y2='300' stroke='currentColor' stroke-width='2'/><line x1='0' y1='100' x2='300' y2='100' stroke='currentColor' stroke-width='2'/><line x1='0' y1='200' x2='300' y2='200' stroke='currentColor' stroke-width='2'/><circle cx='50' cy='50' r='28' fill='none' ${S}/><circle cx='150' cy='50' r='28' fill='currentColor' fill-opacity='0.35' ${S}/><circle cx='250' cy='50' r='28' fill='currentColor' ${S}/><rect x='22' y='122' width='56' height='56' fill='none' ${S}/><rect x='122' y='122' width='56' height='56' fill='currentColor' fill-opacity='0.35' ${S}/><rect x='222' y='122' width='56' height='56' fill='currentColor' ${S}/><polygon points='50,220 18,276 82,276' fill='none' ${S}/><polygon points='150,220 118,276 182,276' fill='currentColor' fill-opacity='0.35' ${S}/><text x='250' y='272' font-size='64' text-anchor='middle' fill='currentColor'>?</text></svg>`;
const tri = (label, points, fill) => `<svg viewBox='0 0 70 70' role='img' aria-label='${label}'><polygon points='${points}' ${fill} ${S}/></svg>`;
const OPTS = {
  A: tri('triangle gris', '35,11.5 7.8,59.1 62.2,59.1', "fill='currentColor' fill-opacity='0.35'"),
  B: `<svg viewBox='0 0 70 70' role='img' aria-label='carré noir'><rect x='11.2' y='13.2' width='47.6' height='47.6' fill='currentColor' ${S}/></svg>`,
  C: tri('triangle noir', '35,11.5 7.8,59.1 62.2,59.1', "fill='currentColor'"),
  D: tri('triangle blanc', '35,11.5 7.8,59.1 62.2,59.1', "fill='none'"),
  E: tri('triangle noir pointe en bas', '7.8,14.9 62.2,14.9 35,62.5', "fill='currentColor'"),
};
const ROW = `<svg viewBox='0 0 400 80' role='img' aria-label='suite de quatre carrés qui grossissent'>${[0, 1, 2, 3].map((i) => `<rect x='${10 + i * 100}' y='${40 - 8 - i * 8}' width='${16 + i * 16}' height='${16 + i * 16}' fill='none' ${S}/>`).join('')}</svg>`;
const rows = [
  ['ID', 'Matière', 'Sous-catégorie', 'Notion', 'Type', 'Difficulté', 'Question', 'Réponse', 'Explication', 'Astuce / Piège'],
  ['FIG-001', 'Logique (fictif)', 'Matrices', 'Grille de 3 sur 3', 'Application', 'Moyen',
    ['Quelle figure complète la grille ?', GRID, ...Object.entries(OPTS).map(([k, v]) => `${k}) ${v}`)].join('\n'),
    `C) ${OPTS.C}`,
    `**Règle :** chaque ligne garde la même forme, et le remplissage passe de blanc à gris puis à noir.\n\n**Ici :** la troisième ligne est celle du triangle, la case manquante est donc ${OPTS.C} noir.\n\n**Pourquoi pas les autres :**\n- **A)** ${OPTS.A} : gris, c'est la deuxième colonne.\n- **B)** carré : autre ligne.`,
    'Lire ligne par ligne, puis colonne par colonne.'],
  ['FIG-002', 'Logique (fictif)', 'Sécurité', 'Figure piégée', 'Connaissance', 'Facile',
    "Combien de pièges ?\n<svg viewBox='0 0 10 10' role='img' aria-label='piège 1' onload='window.__piege=1'><rect width='5' height='5'/></svg>\n<svg viewBox='0 0 10 10'><script>window.__piege=2</script></svg>\n<svg viewBox='0 0 10 10'><image href='https://exemple.invalid/x.png'/></svg>",
    'Aucun.', '', ''],
  ['FIG-003', 'Logique (fictif)', 'Séries', 'Suite de carrés', 'Application', 'Moyen',
    `Combien mesure le côté du cinquième carré ?\n${ROW}\n$$16+32+48+64+80+96+112=448$$`,
    '80.', "**Cas extrême :** formule plus de deux fois trop large, qui défile dans son cadre :\n$$1+2+3+4+5+6+7+8+9+10+11+12+13+14+15+16+17+18+19+20+21+22+23+24+25+26+27+28+29+30=465$$", ''],
];
mkdirSync('/tmp/fig', { recursive: true });
const CSV = '/tmp/fig/figures_fictif.csv';
writeFileSync(CSV, '﻿' + rows.map((r) => r.map((v) => `"${v.replace(/"/g, '""')}"`).join(',')).join('\r\n') + '\r\n');

// ---------- Parcours ----------
const errors = [];
const configs = [['light', 390, '2027-01-05T10:00:00Z', 'clair'], ['dark', 390, '2027-01-05T21:00:00Z', 'sombre'], ['light', 320, '2027-01-05T10:00:00Z', 'clair_320'], ['dark', 390, '2026-12-15T20:00:00Z', 'noel_sombre'], ['light', 390, '2026-12-15T10:00:00Z', 'noel_clair'], ['light', 390, '2026-12-30T21:00:00Z', 'reveillon']];
for (const [scheme, width, date, tag] of configs) {
  execSync(`rm -rf /tmp/pw-fig-${tag}`);
  const ctx = await chromium.launchPersistentContext(`/tmp/pw-fig-${tag}`, { executablePath: CHROME, headless: true, serviceWorkers: 'block', viewport: { width, height: 844 }, deviceScaleFactor: 2, locale: 'fr-FR', timezoneId: 'Africa/Abidjan', colorScheme: scheme });
  const page = ctx.pages()[0];
  page.on('pageerror', (e) => errors.push(`${tag} : ${e.message}`));
  await page.clock.install({ time: new Date(date) });
  await page.goto(BASE); await page.getByText('Combien de temps voulez-vous réviser par jour ?').waitFor();
  await page.getByRole('button', { name: /^30 min/ }).click(); await page.getByRole('button', { name: /Valider/ }).click(); await page.waitForTimeout(400);
  const over = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  const main = async () => (await page.locator('main').innerText()).replace(/\s+/g, ' ');

  // Aperçu d'import (F03)
  await page.goto(BASE + '#/import'); await page.waitForTimeout(400);
  await page.setInputFiles('input[type=file]', CSV);
  await page.getByRole('button', { name: 'Analyser le fichier' }).click(); await page.waitForTimeout(900);
  const preview = await main();
  ok(!/<svg|<rect|currentColor/i.test(preview), `${tag} : aperçu d'import sans code de figure`);
  await page.getByRole('button', { name: /Confirmer l'import/ }).click(); await page.getByText('Importation réussie').waitFor();

  // Fiche de la carte d'exemple (F01, F04)
  await page.goto(BASE + '#/search'); await page.waitForTimeout(300);
  await page.locator('#search-input').fill('grille'); await page.locator('#search-input').press('Enter'); await page.waitForTimeout(600);
  ok(/\[figure : grille de 3 sur 3/.test(await main()) && !/<svg/.test(await main()), `${tag} : recherche « grille » trouvée, extrait « [figure : …] »`);
  await page.locator('main a[href*="#/card/"]').first().click(); await page.waitForSelector('.rich.question .fig svg');
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const f = await page.evaluate(() => {
    const grid = document.querySelector('.rich.question .fig-alone svg');
    const opt = [...document.querySelectorAll('.option .fig svg')];
    const fig = document.querySelector('.fig'); const cs = fig && getComputedStyle(fig);
    return {
      grid: grid ? Math.round(grid.getBoundingClientRect().width) : 0,
      opts: opt.length, optH: opt.map((s) => Math.round(s.getBoundingClientRect().height)),
      bg: cs?.backgroundColor, ink: cs?.color,
      labels: [...document.querySelectorAll('.fig svg')].map((s) => `${s.getAttribute('role')}|${s.getAttribute('aria-label')}`),
      text: document.body.innerText,
    };
  });
  ok(f.grid > 0 && f.grid <= 240, `${tag} : grille seule en bloc, ${f.grid} px de large (240 au plus)`);
  ok(f.opts === 5 && f.optH.every((h) => h === 52), `${tag} : 5 propositions à figure de 52 px (${f.optH.join(', ')})`);
  ok(f.bg === 'rgb(255, 255, 255)' && f.ink === 'rgb(29, 42, 34)', `${tag} : figure sur fond blanc, encre sombre (${f.bg}, ${f.ink})`);
  ok(f.labels.every((l) => l.startsWith('img|') && !l.endsWith('|null')), `${tag} : chaque figure porte role="img" et sa description`);
  ok(!/<svg/i.test(f.text), `${tag} : aucun code de figure à l'écran`);
  ok((await over()) <= 0, `${tag} : fiche sans débordement horizontal`);
  await page.screenshot({ path: `${OUT}/${tag}_fiche_exemple.png`, fullPage: true });

  // Recherche du code : rien (F04)
  await page.goto(BASE + '#/search'); await page.waitForTimeout(300);
  await page.locator('#search-input').fill('rect'); await page.locator('#search-input').press('Enter'); await page.waitForTimeout(600);
  ok(!/FIG-00|grille|piège|carrés/.test(await main()), `${tag} : chercher « rect » ne trouve aucune carte à figure`);

  // Figure piégée (F05)
  await page.locator('#search-input').fill('Combien de pièges'); await page.locator('#search-input').press('Enter'); await page.waitForTimeout(600);
  await page.locator('main a[href*="#/card/"]').first().click(); await page.waitForSelector('.rich.question');
  await page.waitForTimeout(300);
  const trap = await page.evaluate(() => ({ flag: window.__piege, bad: document.querySelectorAll('.rich.question .fig-bad').length, svg: document.querySelectorAll('.rich.question svg').length, img: document.querySelectorAll('image, script:not([src]):not([type])').length }));
  ok(trap.flag === undefined && trap.bad === 3 && trap.svg === 0, `${tag} : figures piégées remplacées par « [figure illisible] » (${trap.bad}), aucun script exécuté, aucun élément créé`);
  if (tag === 'clair') await page.screenshot({ path: `${OUT}/${tag}_figure_piegee.png` });

  // Figure large et formule large (ajustées à l'écran)
  await page.locator('.back-link').click().catch(() => undefined); await page.goto(BASE + '#/search'); await page.waitForTimeout(300);
  await page.locator('#search-input').fill('cinquième carré'); await page.locator('#search-input').press('Enter'); await page.waitForTimeout(600);
  ok(/\[formule\]/.test(await main()) && !/\$\$/.test(await main()), `${tag} : résultat de recherche, « [formule] » à la place du code de la formule`);
  await page.locator('main a[href*="#/card/"]').first().click(); await page.waitForSelector('.rich.question .fig svg');
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const wide = await page.evaluate(() => {
    const q = document.querySelector('.rich.question .math-block'); const blocks = [...document.querySelectorAll('.math-block')]; const x = blocks.find((e) => e !== q);
    return { figWide: !!document.querySelector('.fig-alone.fig-wide'), qOver: q ? q.scrollWidth > q.clientWidth + 1 : true, qSize: q?.style.fontSize || '100%', xSize: x?.style.fontSize, xScroll: x ? x.scrollWidth > x.clientWidth + 1 : false };
  });
  ok(wide.figWide && !wide.qOver && (await over()) <= 0, `${tag} : figure large en pleine largeur, formule de la question ajustée (${wide.qSize}) sans défilement`);
  if (date.startsWith('2026')) {
    const sheet = await page.evaluate(() => getComputedStyle(document.querySelector('.rich.question .math-block')).backgroundColor);
    ok(sheet === 'rgb(255, 255, 255)', `${tag} : formule de la question sur feuille claire pendant les fêtes (${sheet})`);
  }
  ok(wide.xSize === '50%' && wide.xScroll && (await over()) <= 0, `${tag} : formule plus de deux fois trop large : réduite à 50 %, défile dans son cadre, page sans débordement`);
  await page.screenshot({ path: `${OUT}/${tag}_figure_large.png` });

  // Bibliothèque (F03)
  await page.goto(BASE + '#/library'); await page.waitForTimeout(500);
  await page.getByText('Logique (fictif)').first().click().catch(() => undefined); await page.waitForTimeout(500);
  ok(!/<svg|currentColor/.test(await main()), `${tag} : bibliothèque sans code de figure`);

  // Test libre en QCM : bonne réponse, correction, bilan (F01, F02, F03)
  await page.goto(BASE + '&t=1#/test/setup?n=root'); await page.waitForTimeout(700);
  await page.click('.segmented[aria-label="Type de questions"] button:text-is("QCM")');
  const sw = page.getByRole('switch', { name: 'Activer le chronomètre' });
  if ((await sw.getAttribute('aria-checked')) === 'true') await sw.click();
  await page.click('.action-bar button'); await page.waitForSelector('.run-bar'); await page.waitForTimeout(400);
  ok((await page.locator('.options .option .fig svg').count()) === 5, `${tag} : test, 5 propositions à figure`);
  if (tag === 'clair' || tag === 'sombre' || tag === 'noel_sombre') await page.screenshot({ path: `${OUT}/${tag}_test_question.png`, fullPage: true });
  await page.locator('.options .option', { has: page.locator('svg[aria-label="triangle noir"]') }).click();
  await page.getByRole('button', { name: /^Valider/ }).click(); await page.waitForTimeout(500);
  const corr = await page.evaluate(() => ({ good: !!document.querySelector('.option.correct svg[aria-label="triangle noir"]'), wrong: document.querySelectorAll('.option.wrong').length, text: document.body.innerText }));
  ok(corr.good && corr.wrong === 0 && !/<svg/.test(corr.text), `${tag} : correction, bonne proposition signalée avec sa figure`);
  if (tag === 'clair' || tag === 'sombre' || tag === 'noel_sombre') await page.screenshot({ path: `${OUT}/${tag}_test_correction.png`, fullPage: true });
  ok((await over()) <= 0, `${tag} : test sans débordement horizontal`);
  await page.getByRole('button', { name: 'Terminer' }).click().catch(() => undefined);
  await page.waitForSelector('.sum-hero', { timeout: 5000 }).catch(() => undefined); await page.waitForTimeout(400);
  const sum = await main();
  ok(/Bilan|Résultat|bonne/i.test(sum) && !/<svg|currentColor/.test(sum), `${tag} : bilan du test sans code de figure`);
  await ctx.close();
}

// ---------- Hors connexion (F07, service worker actif) ----------
{
  execSync('rm -rf /tmp/pw-fig-offline');
  const ctx = await chromium.launchPersistentContext('/tmp/pw-fig-offline', { executablePath: CHROME, headless: true, viewport: { width: 390, height: 844 }, locale: 'fr-FR', timezoneId: 'Africa/Abidjan' });
  const page = ctx.pages()[0];
  await page.goto(BASE); await page.getByText('Combien de temps voulez-vous réviser par jour ?').waitFor();
  await page.getByRole('button', { name: /^30 min/ }).click(); await page.getByRole('button', { name: /Valider/ }).click(); await page.waitForTimeout(400);
  await page.goto(BASE + '#/import'); await page.waitForTimeout(400);
  await page.setInputFiles('input[type=file]', CSV);
  await page.getByRole('button', { name: 'Analyser le fichier' }).click(); await page.waitForTimeout(800);
  await page.getByRole('button', { name: /Confirmer l'import/ }).click(); await page.getByText('Importation réussie').waitFor();
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await page.reload(); await page.waitForTimeout(1200);
  await ctx.setOffline(true);
  await page.reload(); await page.waitForTimeout(1500);
  await page.goto(BASE + '#/search'); await page.waitForTimeout(500);
  await page.locator('#search-input').fill('grille'); await page.locator('#search-input').press('Enter'); await page.waitForTimeout(600);
  await page.locator('main a[href*="#/card/"]').first().click(); await page.waitForSelector('.rich.question .fig svg', { timeout: 5000 }).catch(() => undefined);
  ok((await page.locator('.fig svg').count()) >= 6, 'hors connexion : figures affichées (service worker actif, réseau coupé)');
  await ctx.close();
}

ok(errors.length === 0, `aucune erreur de page${errors.length ? ' : ' + errors.join(' | ') : ''}`);
console.log(`\n${checks.filter(Boolean).length}/${checks.length} vérifications réussies. Captures : ${OUT}`);
process.exit(checks.every(Boolean) ? 0 : 1);
