// Import de plusieurs fichiers (12 décembre 2026, demande d'Al) : collection choisie pour chaque fichier, nouvelle ou existante.
// Cas d'usage : un fichier mis à jour arrive sous un autre nom (economie_v2.csv) ; il doit mettre à jour la collection existante.
// Cartes fictives écrites dans /tmp/choix. Captures dans OUT (WIDTH, SCHEME) ; contrôles OK / ÉCHEC (Chrome automatisé).
import { chromium } from 'playwright-core';
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/app/index.html?v=choix';
const OUT = process.env.OUT ?? '/tmp/choix-out'; const TAG = process.env.TAG ?? 'choix';
const W = Number(process.env.WIDTH ?? 390); const CHECKS = process.env.CHECKS !== '0';
// DATE : date simulée (2027 : thème par défaut ; 2026-12-01 au 29 : Noël ; 30 et 31 : Réveillon)
const DATE = process.env.DATE ?? '2027-01-05T10:00:00Z';
execSync(`mkdir -p ${OUT} /tmp/choix && rm -rf /tmp/pw-choix-${TAG}`);
const HEAD = 'ID,Matière,Thème,Notion,Question,Réponse';
const ECO = ['E1,Économie,Monnaie,Inflation,Définissez l’inflation.,Hausse générale des prix.', 'E2,Économie,Monnaie,BCE,Objectif de la BCE ?,La stabilité des prix.'];
const csv = (name, rows) => writeFileSync(`/tmp/choix/${name}`, [HEAD, ...rows].join('\n') + '\n');
csv('economie.csv', ECO);
csv('droit.csv', ['D1,Droit,Constitution,Normes,Qu’est-ce que le bloc de constitutionnalité ?,Normes de valeur constitutionnelle.']);
csv('economie_v2.csv', [...ECO, 'E3,Économie,Monnaie,Masse,Qu’est-ce que M3 ?,Un agrégat monétaire.']);
csv('anglais.csv', ['A1,Anglais,Grammaire,Prétérit,Past tense of « go » ?,Went.', 'A2,Anglais,Grammaire,Prétérit,Past tense of « see » ?,Saw.']);

const ctx = await chromium.launchPersistentContext(`/tmp/pw-choix-${TAG}`, { executablePath: '/usr/bin/google-chrome', headless: true, serviceWorkers: 'block', viewport: { width: W, height: 844 }, deviceScaleFactor: 2, locale: 'fr-FR', timezoneId: 'Africa/Abidjan', colorScheme: process.env.SCHEME ?? 'light' });
const page = ctx.pages()[0];
await page.clock.install({ time: new Date(DATE) });
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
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

let fails = 0;
const check = (ok, label) => { if (!CHECKS) return; console.log(`${ok ? 'OK    ' : 'ÉCHEC '}  ${label}`); if (!ok) fails++; };
const rowsOf = () => page.locator('.batch-file').evaluateAll((els) => els.map((e) => ({
  name: e.querySelector('.batch-name')?.textContent, tag: e.querySelector('.batch-tag')?.textContent,
  checked: e.querySelector('.batch-check')?.checked ?? null,
  dest: e.querySelector('.batch-dest select')?.selectedOptions[0]?.textContent ?? '',
  options: [...(e.querySelector('.batch-dest select')?.options ?? [])].map((o) => o.textContent),
  body: [...e.querySelectorAll('p')].map((p) => p.innerText).join(' '),
})));
const row = async (n) => (await rowsOf()).find((r) => r.name === n);
const settle = async () => { await page.waitForFunction(() => !document.querySelector('.batch-dest select[disabled]')); await page.waitForTimeout(200); };
const shot = (n) => page.screenshot({ path: `${OUT}/${TAG}_${n}.png`, fullPage: true });
const db = () => page.evaluate(async () => {
  const d = await new Promise((res, rej) => { const r = indexedDB.open('flashcards-ena'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const all = (s) => new Promise((res) => { const q = d.transaction(s).objectStore(s).getAll(); q.onsuccess = () => res(q.result); });
  const cols = await all('collections'); const cards = await all('cards'); d.close();
  return cols.map((c) => ({ name: c.name, files: c.sourceFiles, ids: cards.filter((k) => k.collectionId === c.collectionId).map((k) => k.externalId).sort() }));
});

await page.goto(BASE); await page.getByText('Combien de temps voulez-vous réviser par jour ?').waitFor();
await page.getByRole('button', { name: /^30 min/ }).click(); await page.getByRole('button', { name: /^Valider/ }).click(); await page.waitForTimeout(400);
// Premier import : économie et droit
await page.goto(BASE + '&r=1#/import'); await page.waitForTimeout(400);
await page.setInputFiles('input[type=file]', ['/tmp/choix/economie.csv', '/tmp/choix/droit.csv']);
await page.getByText(/fichiers analysés/).waitFor({ timeout: 15000 }); await page.waitForTimeout(200);
await page.locator('.action-bar button').click(); await page.getByText(/Importation (réussie|terminée)/).waitFor({ timeout: 30000 });

// Second import : la nouvelle version de l'économie arrive sous un autre nom, avec un fichier d'anglais
await page.getByRole('button', { name: "Importer d'autres fichiers" }).click(); await page.waitForTimeout(300);
await page.setInputFiles('input[type=file]', ['/tmp/choix/economie_v2.csv', '/tmp/choix/anglais.csv']);
await page.getByText(/fichiers analysés/).waitFor({ timeout: 15000 }); await settle();
let v2 = await row('economie_v2.csv');
check(v2.dest === 'Nouvelle collection « economie v2 »' && /3 nouvelles cartes/.test(v2.body), `proposition automatique : « ${v2.dest} », ${v2.body}`);
check(JSON.stringify(v2.options) === JSON.stringify(['Nouvelle collection « economie v2 »', 'Mettre à jour « economie »', 'Mettre à jour « droit »']), `choix proposés : ${v2.options.join(' | ')}`);
await shot('1_proposition');

await page.getByLabel('Collection pour economie_v2.csv').selectOption({ label: 'Mettre à jour « economie »' }); await settle();
v2 = await row('economie_v2.csv');
check(v2.tag === 'Prêt' && v2.checked && /1 nouvelle carte · 0 modifiée · 2 inchangées/.test(v2.body), `après le choix : ${v2.tag}, ${v2.body}`);
const btn = await page.locator('.action-bar button').innerText();
check(btn === 'Importer les 2 fichiers (3 cartes)', `bouton : « ${btn} »`);
await shot('2_choix_mise_a_jour');
const ct = await contrast(['.batch-dest select', '.batch-dest span', '.batch-name', '.batch-file p', '.batch-tag']);
check(ct.v >= 4.5, `contraste minimal : ${ct.v.toFixed(2)}:1 (${ct.s})`);

// Deux fichiers vers la même collection : vérification demandée ; un fichier décoché reste décoché
await page.getByLabel('Collection pour anglais.csv').selectOption({ label: 'Mettre à jour « economie »' }); await settle();
const rs = await rowsOf();
check(rs.every((r) => r.tag === 'À vérifier') && rs.every((r) => /même collection/.test(r.body)), 'deux fichiers vers la même collection : à vérifier');
await shot('3_meme_collection');
await page.getByLabel('Collection pour anglais.csv').selectOption({ label: 'Nouvelle collection « anglais »' }); await settle();
await page.getByRole('checkbox', { name: 'anglais.csv' }).uncheck();
await page.getByLabel('Collection pour economie_v2.csv').selectOption({ label: 'Nouvelle collection « economie v2 »' }); await settle();
await page.getByLabel('Collection pour economie_v2.csv').selectOption({ label: 'Mettre à jour « economie »' }); await settle();
check((await row('anglais.csv')).checked === false && (await row('economie_v2.csv')).checked === true, 'un fichier décoché reste décoché après un changement de collection');
await page.getByRole('checkbox', { name: 'anglais.csv' }).check();

// « Vérifier fichier par fichier » reprend la collection choisie
await page.getByRole('button', { name: 'Vérifier fichier par fichier' }).click(); await page.waitForTimeout(300);
const radio = (await page.locator('input[name=target]:checked').evaluate((el) => el.closest('label').innerText)).trim();
const sel = await page.locator('select[aria-label="Collection à mettre à jour"]').evaluate((s) => s.selectedOptions[0]?.textContent);
check(/Mettre à jour une collection existante/.test(radio) && sel === 'economie', `parcours détaillé : « ${radio} », « ${sel} »`);
await page.locator('.back-link').first().click(); await page.waitForTimeout(300); await settle();
check((await row('economie_v2.csv')).dest === 'Mettre à jour « economie »', 'retour à l\'import groupé : le choix est conservé');

await page.locator('.action-bar button').click(); await page.getByText(/Importation (réussie|terminée)/).waitFor({ timeout: 30000 }); await page.waitForTimeout(300);
await shot('4_resultat');
const cols = await db();
const eco = cols.find((c) => c.name === 'economie');
check(cols.length === 3 && eco && JSON.stringify(eco.ids) === '["E1","E2","E3"]', `collections : ${cols.map((c) => `${c.name} (${c.ids.length})`).join(', ')}`);
check(eco?.files.includes('economie_v2.csv'), `la collection retient le nouveau nom de fichier : ${eco?.files.join(', ')}`);
// Le même fichier, une autre fois : la mise à jour est proposée d'elle-même
await page.getByRole('button', { name: "Importer d'autres fichiers" }).click(); await page.waitForTimeout(300);
await page.setInputFiles('input[type=file]', ['/tmp/choix/economie_v2.csv', '/tmp/choix/droit.csv']);
await page.getByText(/fichiers analysés/).waitFor({ timeout: 15000 }); await settle();
v2 = await row('economie_v2.csv');
check(v2.dest === 'Mettre à jour « economie »' && v2.tag === 'Rien à importer', `réimport : « ${v2.dest} », ${v2.tag}`);
check(errors.length === 0, `aucune erreur de page${errors.length ? ` : ${errors.join(' | ')}` : ''}`);
await ctx.close();
if (CHECKS) { console.log(fails ? `${fails} échec(s)` : 'Tous les contrôles sont réussis'); process.exit(fails ? 1 : 0); }
