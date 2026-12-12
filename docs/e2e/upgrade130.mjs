// Mise à jour PWA 1.3.0 → 1.3.1 à la même adresse, profil de navigateur persistant (Chrome automatisé, pas un appareil réel).
// Données créées par la 1.3.0 elle-même (temps choisi, sauvegarde 1.2.0 fictive restaurée, une révision faite), puis service
// worker 1.3.1 servi à la place : bandeau, mise à jour, données identiques, temps non redemandé, cache, hors connexion.
// Prérequis : builds 1.3.0 (V130) et 1.3.1 (V131), sauvegarde fictive (DATA), Chrome (CHROME).
import { chromium } from 'playwright-core';
import { execSync, spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const V130 = process.env.V130 ?? '/tmp/rel/Flashcard-1.3.0/dist';
const V131 = process.env.V131 ?? new URL('../../dist', import.meta.url).pathname;
const DATA = process.env.DATA ?? '/tmp/up-fictive-120.json';
const PORT = Number(process.env.PORT ?? 8791);
const ROOT = `/tmp/up-root-${PORT}`;
const BASE = `http://127.0.0.1:${PORT}/flashcard/`;
const PROFILE = `/tmp/pw-up130-${PORT}`;
execSync(`rm -rf ${ROOT} ${PROFILE}`);
mkdirSync(ROOT, { recursive: true });
const serve = (dir) => execSync(`ln -sfn ${dir} ${ROOT}/flashcard`);
serve(V130);
const srv = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', ROOT], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 800));

const checks = [];
const ok = (c, label) => { checks.push(!!c); console.log(c ? 'OK     ' : 'ÉCHEC  ', label); };
const ctx = await chromium.launchPersistentContext(PROFILE, { executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, viewport: { width: 390, height: 844 }, locale: 'fr-FR', timezoneId: 'Africa/Abidjan' });
const page = ctx.pages()[0];
const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('dialog', (d) => d.accept());
const text = async () => (await page.locator('body').innerText()).replace(/\s+/g, ' ');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const question = page.getByText('Combien de temps voulez-vous réviser par jour ?');
const answerTime = async () => {
  await question.waitFor({ timeout: 6000 }).catch(() => undefined);
  if (await question.isVisible()) { await page.getByRole('button', { name: /^30 min/ }).click(); await page.getByRole('button', { name: /^Valider/ }).click(); await page.waitForTimeout(600); }
};
const dump = () => page.evaluate(() => new Promise((resolve, reject) => {
  const rq = indexedDB.open('flashcards-ena');
  rq.onerror = () => reject(rq.error);
  rq.onsuccess = async () => {
    const db = rq.result;
    const out = { version: db.version, stores: [...db.objectStoreNames].sort(), data: {} };
    for (const s of out.stores) out.data[s] = await new Promise((r) => { const q = db.transaction(s).objectStore(s).getAll(); q.onsuccess = () => r(q.result); });
    db.close();
    resolve(out);
  };
}));

// ---------- 1.3.0 : données créées par l'application elle-même ----------
await page.goto(BASE);
await page.evaluate(() => navigator.serviceWorker.ready);
await answerTime();
await page.goto(BASE + '#/restore');
await page.setInputFiles('input[type=file]', DATA);
await page.getByText('Contenu de la sauvegarde').first().waitFor({ timeout: 10000 });
if (await page.locator("text=J'ai vérifié que le fichier de sauvegarde").count()) await page.check("text=J'ai vérifié que le fichier de sauvegarde");
await page.click('.action-bar button');
await page.waitForTimeout(3000);
await answerTime();
// Une révision faite dans la 1.3.0
await page.goto(BASE + '#/');
await page.waitForTimeout(800);
const start = page.getByRole('button', { name: /Commencer|Reprendre|Réviser/ }).first();
if (await start.count()) {
  await start.click(); await page.waitForTimeout(800);
  const show = page.getByRole('button', { name: /Voir la réponse|Afficher la réponse/ });
  if (await show.count()) { await show.first().click(); await page.waitForTimeout(300); }
  const good = page.getByRole('button', { name: /^Bien/ });
  if (await good.count()) { await good.first().click(); await page.waitForTimeout(600); }
  else { const opt = page.locator('.option:not([disabled])'); if (await opt.count()) { await opt.first().click(); const v = page.getByRole('button', { name: /^Valider/ }); if (await v.count()) await v.click(); await page.waitForTimeout(600); } }
}
await page.goto(BASE + '#/more?p=app'); await page.waitForTimeout(600);
ok((await text()).includes('1.3.0'), '1.3.0 servie, service worker actif');
const before = await dump();
const cacheBefore = await page.evaluate(async () => caches.keys());
const counts = Object.fromEntries(before.stores.map((s) => [s, before.data[s].length]));
ok(before.version === 5 && counts.cards > 0 && counts.reviewLog > 0, `1.3.0 : base version ${before.version}, ${JSON.stringify(counts)}`);

// ---------- 1.3.1 servie à la même adresse ----------
serve(V131);
await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.update()).catch(() => undefined);
const banner = page.locator('.system-banner button', { hasText: 'Mettre à jour' });
await banner.waitFor({ timeout: 15000 }).catch(() => undefined);
ok((await banner.count()) > 0, 'bandeau « Mettre à jour » affiché par la 1.3.0');
await Promise.all([page.waitForEvent('framenavigated', { timeout: 15000 }).catch(() => undefined), banner.click()]);
await page.waitForTimeout(2500);
ok(!(await question.isVisible()), 'temps de révision non redemandé');
const after = await dump();
ok(after.version === before.version && same(after.stores, before.stores), `base inchangée : version ${after.version}, ${after.stores.length} magasins`);
for (const s of before.stores) ok(same(before.data[s], after.data[s]), `${s} identiques (${after.data[s].length})`);
const cacheAfter = await page.evaluate(async () => caches.keys());
ok(cacheAfter.length === 1 && /^flashcards-ena-1\.3\.1-/.test(cacheAfter[0]) && cacheBefore.every((c) => !cacheAfter.includes(c)), `cache : ${cacheBefore.join(', ')} remplacé par ${cacheAfter.join(', ')}`);
await page.goto(BASE + '#/more?p=app'); await page.waitForTimeout(600);
ok((await text()).includes('1.3.1'), 'version affichée : 1.3.1');
await page.goto(BASE + '#/more?p=ai'); await page.waitForTimeout(600);
ok((await text()).includes('Créer des cartes avec une IA'), 'nouveauté présente : Créer des cartes avec une IA');
// Hors connexion
srv.kill();
await ctx.setOffline(true);
await page.goto(BASE + '#/library').catch(() => undefined);
await page.waitForTimeout(1500);
ok((await text()).includes('Bibliothèque') || (await text()).includes('Biblio'), 'hors connexion : bibliothèque affichée');
await page.goto(BASE + '#/more?p=app').catch(() => undefined); await page.waitForTimeout(800);
ok((await text()).includes('1.3.1'), 'hors connexion : version 1.3.1');
ok(errors.length === 0, `aucune erreur de page${errors.length ? ` : ${errors.join(' | ')}` : ''}`);
await ctx.close();
const n = checks.filter(Boolean).length;
console.log(`${n}/${checks.length}`);
process.exit(n === checks.length ? 0 : 1);
