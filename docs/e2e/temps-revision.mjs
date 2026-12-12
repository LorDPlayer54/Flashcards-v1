// Temps de révision (12 décembre 2026, retours d'Al) : propositions en minutes, « Autre durée » qui fait apparaître la saisie,
// boutons − et + de même hauteur que le champ, dans la largeur des propositions. Premier lancement et Plus › Temps de révision.
// Captures TAG_*.png dans OUT (WIDTH, SCHEME) ; contrôles affichés OK / ÉCHEC (Chrome automatisé, pas un téléphone).
import { chromium } from 'playwright-core';
import { execSync } from 'node:child_process';
const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/app/index.html?v=t';
const OUT = process.env.OUT ?? '/tmp/temps'; const TAG = process.env.TAG ?? 'v2';
const W = Number(process.env.WIDTH ?? 390); const CHECKS = process.env.CHECKS !== '0';
// DATE : date simulée (2027 : thème par défaut ; 2026-12-01 au 29 : Noël ; 30 et 31 : Réveillon)
const DATE = process.env.DATE ?? '2027-01-05T10:00:00Z';
execSync(`mkdir -p ${OUT} && rm -rf /tmp/pw-temps-${TAG}`);
const ctx = await chromium.launchPersistentContext(`/tmp/pw-temps-${TAG}`, { executablePath: '/usr/bin/google-chrome', headless: true, serviceWorkers: 'block', viewport: { width: W, height: 844 }, deviceScaleFactor: 2, locale: 'fr-FR', timezoneId: 'Africa/Abidjan', colorScheme: process.env.SCHEME ?? 'light' });
const page = ctx.pages()[0];
await page.clock.install({ time: new Date(DATE) });
let fails = 0;
const check = (ok, label) => { if (!CHECKS) return; console.log(`${ok ? 'OK    ' : 'ÉCHEC '}  ${label}`); if (!ok) fails++; };
const shot = (n) => page.screenshot({ path: `${OUT}/${TAG}_${n}.png`, clip: { x: 0, y: 0, width: W, height: 640 } });
// Contraste du texte (WCAG, 4,5:1) des éléments visibles et actifs ; fond : première couleur de fond non transparente en remontant
const lum = (c) => { const m = c.match(/[\d.]+/g).map(Number); const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(m[0]) + 0.7152 * f(m[1]) + 0.0722 * f(m[2]); };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const contrast = async (selectors) => {
  const r = await page.evaluate((sels) => {
    const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const b = getComputedStyle(e).backgroundColor; if (b && !/rgba\(0, 0, 0, 0\)|transparent/.test(b)) return b; } return 'rgb(255, 255, 255)'; };
    return sels.flatMap((s) => [...document.querySelectorAll(s)].filter((e) => e.offsetParent && !e.disabled).map((e) => ({ s, fg: getComputedStyle(e).color, bg: bgOf(e) })));
  }, selectors);
  let worst = { v: 99 };
  for (const x of r) { const v = ratio(x.fg, x.bg); if (v < worst.v) worst = { v, ...x }; }
  return worst;
};
const field = page.locator('#daily-minutes');
const minus = page.getByRole('button', { name: '5 minutes de moins' });
const plus = page.getByRole('button', { name: '5 minutes de plus' });
const other = page.getByRole('button', { name: /^Autre durée/ });

await page.goto(BASE); await page.getByText('Combien de temps voulez-vous réviser par jour ?').waitFor();
const labels = await page.locator('.daily-time-picker .quickset button').allInnerTexts();
check(JSON.stringify(labels) === JSON.stringify(['15 min', '30 min', '45 min', '60 min', 'Autre durée']), `propositions en minutes seulement : ${labels.join(' · ')}`);
check((await field.count()) === 0, 'saisie absente tant que « Autre durée » n\'est pas appuyé');
await shot('1_premier_lancement');

await other.click();
check((await field.count()) === 1 && (await field.inputValue()) === '', 'appui sur « Autre durée » : la saisie apparaît, vide');
check(await minus.isDisabled(), '« − » inactif tant que rien n\'est saisi');
await plus.click();
check((await field.inputValue()) === '5', '« + » depuis un champ vide : 5 minutes (le minimum)');
for (let i = 0; i < 3; i++) await plus.click();
check((await field.inputValue()) === '20', '« + » par pas de 5 minutes : 20');
const box = async (l) => l.boundingBox();
const [bm, bf, bp] = [await box(minus), await box(field), await box(plus)];
const chips = await page.locator('.daily-time-picker .quickset').boundingBox();
check(Math.abs(bm.height - bf.height) < 1 && Math.abs(bp.height - bf.height) < 1, `« − », champ et « + » de même hauteur (${bm.height}, ${bf.height}, ${bp.height} px)`);
check(Math.abs(bm.x - chips.x) < 1 && Math.abs(bp.x + bp.width - (chips.x + chips.width)) < 1, 'rangée − champ + dans la largeur des propositions');
const valider = await page.getByRole('button', { name: /^Valider/ }).innerText();
check(valider === 'Valider : 20 minutes par jour', `bouton en minutes : « ${valider} »`);
await shot('2_premier_lancement_20');
const TEXTS = ['.daily-time-picker .quickset button', '.daily-time-picker .quota-step', '#daily-minutes', '.unit-field .unit', '#daily-minutes-hint'];
let ct = await contrast(TEXTS);
check(ct.v >= 4.5, `contraste minimal (premier lancement) : ${ct.v.toFixed(2)}:1 (${ct.s})`);
await page.getByRole('button', { name: /^30 min/ }).click();
check((await field.count()) === 0, 'une durée proposée referme la saisie');
await other.click();
check((await field.inputValue()) === '30', '« Autre durée » repart de la durée choisie (30)');
await minus.click();
check((await field.inputValue()) === '25', '« − » : 25');
await page.getByRole('button', { name: /^Valider/ }).click(); await page.waitForTimeout(500);

await page.goto(BASE + '&r=2#/more?p=time'); await page.waitForTimeout(600);
check((await field.count()) === 0, 'Plus › Temps : saisie absente à l\'ouverture');
const otherText = await other.innerText();
check(otherText === 'Autre durée : 25 min', `durée enregistrée rappelée sur le bouton : « ${otherText} »`);
await shot('3_plus_temps_ouverture');
await other.click(); await field.fill('2'); await field.blur(); await page.waitForTimeout(300);
const err = await page.locator('#daily-minutes-hint').innerText();
check(/entre 5 et 240/.test(err), `saisie « 2 » refusée : « ${err} »`);
await shot('4_plus_temps_2');
await field.fill('90'); await field.blur(); await page.waitForTimeout(500);
const status = await page.locator('.panel .help[role="status"]').innerText();
check(status === 'Enregistré : 90 minutes de révision par jour.', `confirmation en minutes : « ${status} »`);
await shot('5_plus_temps_90');
ct = await contrast(TEXTS);
check(ct.v >= 4.5, `contraste minimal (Plus) : ${ct.v.toFixed(2)}:1 (${ct.s})`);
await field.fill('240'); await field.blur(); await page.waitForTimeout(300);
check(await plus.isDisabled(), '« + » inactif à 240 minutes');
await field.fill('90'); await field.blur(); await page.waitForTimeout(300);
await page.goto(BASE + '&r=3#/more'); await page.waitForTimeout(600);
const row = await page.locator('a', { hasText: 'Temps de révision par jour' }).innerText();
check(/90 min/.test(row) && !/1 h/.test(row), 'menu Plus : « 90 min »');
await ctx.close();
if (CHECKS) { console.log(fails ? `${fails} échec(s)` : 'Tous les contrôles sont réussis'); process.exit(fails ? 1 : 0); }
