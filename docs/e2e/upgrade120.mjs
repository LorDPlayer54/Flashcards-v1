// Mise à jour PWA 1.2.0 → 1.3.0 à la même adresse, profil de navigateur persistant (Chrome automatisé, pas un appareil réel).
// Données créées par la 1.2.0 elle-même (restauration d'une sauvegarde 1.2.0 dans l'application 1.2.0), puis service worker
// 1.3.0 servi à la place : bandeau, mise à jour, conservation des données, hors connexion, fermeture complète hors connexion.
// Prérequis : builds 1.2.0 (V120) et 1.3.0 (V130), sauvegarde écrite par la 1.2.0 (DATA, par défaut la sauvegarde fictive
// extraite de src/backup/fixtures/sauvegarde-1.2.0-fictive.ts), Chrome (CHROME).
import { chromium } from 'playwright-core';
import { execSync, spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const V120 = process.env.V120 ?? '/home/claude/fc-120/dist';
const V130 = process.env.V130 ?? new URL('../../dist', import.meta.url).pathname;
const DATA = process.env.DATA ?? '/tmp/up-fictive-120.json';
const PORT = Number(process.env.PORT ?? 8790);
const ROOT = `/tmp/up-root-${PORT}`;
const BASE = `http://127.0.0.1:${PORT}/flashcard/`;
const PROFILE = `/tmp/pw-up120-${PORT}`;

execSync(`rm -rf ${ROOT} ${PROFILE}`);
mkdirSync(ROOT, { recursive: true });
const serve = (dir) => execSync(`ln -sfn ${dir} ${ROOT}/flashcard`);
serve(V120);
const srv = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1', '--directory', ROOT], { stdio: 'ignore' });
await new Promise((r) => setTimeout(r, 800));

const checks = [];
const ok = (c, label) => {
  checks.push(!!c);
  console.log(c ? 'OK     ' : 'ÉCHEC  ', label);
};
const launch = () =>
  chromium.launchPersistentContext(PROFILE, {
    executablePath: process.env.CHROME ?? '/usr/bin/google-chrome',
    headless: true,
    viewport: { width: 390, height: 844 },
    locale: 'fr-FR',
    timezoneId: 'Africa/Abidjan',
  });
const errors = [];
const watch = (page) => {
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('dialog', (d) => d.accept());
};
const dump = (page) =>
  page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const rq = indexedDB.open('flashcards-ena');
        rq.onerror = () => reject(rq.error);
        rq.onsuccess = async () => {
          const db = rq.result;
          const out = { version: db.version, stores: [...db.objectStoreNames].sort(), keys: {}, data: {} };
          for (const s of out.stores) {
            const store = db.transaction(s).objectStore(s);
            out.keys[s] = store.keyPath;
            out.data[s] = await new Promise((r) => {
              const q = store.getAll();
              q.onsuccess = () => r(q.result);
            });
          }
          db.close();
          resolve(out);
        };
      }),
  );
const text = async (page) => (await page.locator('body').innerText()).replace(/\s+/g, ' ');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/** Chaque enregistrement d'avant est présent après, avec tous ses champs inchangés ; renvoie les champs ajoutés */
function preserved(before, after, keyPath) {
  const byKey = new Map(after.map((r) => [JSON.stringify(r[keyPath]), r]));
  const added = new Set();
  const changed = [];
  for (const r of before) {
    const a = byKey.get(JSON.stringify(r[keyPath]));
    if (!a) {
      changed.push(`${r[keyPath]} absent`);
      continue;
    }
    for (const [k, v] of Object.entries(r)) if (!same(v, a[k])) changed.push(`${r[keyPath]}.${k}`);
    for (const k of Object.keys(a)) if (!(k in r)) added.add(k);
  }
  return { changed, added: [...added], extra: after.length - before.length };
}

// ---------- 1.2.0 : données créées par l'application elle-même ----------
let ctx = await launch();
let page = ctx.pages()[0];
watch(page);
await page.goto(BASE);
await page.evaluate(() => navigator.serviceWorker.ready);
await page.goto(BASE + '#/more?p=app');
await page.waitForTimeout(500);
ok((await text(page)).includes('1.2.0'), '1.2.0 servie et service worker actif');
await page.goto(BASE + '#/restore');
await page.setInputFiles('input[type=file]', DATA);
await page.getByText('Contenu de la sauvegarde').first().waitFor({ timeout: 10000 });
if (await page.locator("text=J'ai vérifié que le fichier de sauvegarde").count()) await page.check("text=J'ai vérifié que le fichier de sauvegarde");
await page.click('.action-bar button');
await page.getByText('Sauvegarde restaurée').first().waitFor({ timeout: 15000 });
await page.goto(BASE);
await page.waitForTimeout(1200);
const before = await dump(page);
const cacheBefore = await page.evaluate(async () => caches.keys());
const counts = Object.fromEntries(before.stores.map((s) => [s, before.data[s].length]));
ok(before.version === 3 && counts.cards > 0, `1.2.0 : base version ${before.version}, ${JSON.stringify(counts)}`);

// ---------- 1.3.0 servie à la même adresse ----------
serve(V130);
await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.update()).catch(() => undefined);
const banner = page.locator('.system-banner button', { hasText: 'Mettre à jour' });
await banner.waitFor({ timeout: 15000 }).catch(() => undefined);
ok((await banner.count()) > 0, 'bandeau « Une nouvelle version… Mettre à jour » affiché par la 1.2.0');
await Promise.all([page.waitForEvent('framenavigated', { timeout: 15000 }).catch(() => undefined), banner.click()]);
await page.waitForTimeout(2500);
const prompt = page.getByText('Combien de temps voulez-vous réviser par jour ?');
await prompt.waitFor({ timeout: 8000 }).catch(() => undefined);
ok(await prompt.isVisible(), 'après la mise à jour : question du temps de révision posée une fois');
const after = await dump(page);
ok(after.version === 5 && after.stores.includes('device'), `base mise à niveau : version ${after.version}, magasins ${after.stores.join(', ')}`);
// Seul ajout attendu : `historyFrom` sur une carte réinitialisée dans la 1.2.0 (migration v4, arbitrage du lot A)
for (const s of ['cards', 'collections', 'reviewStates', 'sessions']) {
  const p = preserved(before.data[s], after.data[s], before.keys[s]);
  ok(p.changed.length === 0 && p.extra === 0 && p.added.every((k) => k === 'historyFrom'), `${s} conservés (${after.data[s].length})${p.added.length ? `, champs ajoutés : ${p.added.join(', ')}` : ''}${p.changed.length ? ` ; différences : ${p.changed.slice(0, 5).join(', ')}` : ''}`);
}
{
  const p = preserved(before.data.reviewLog, after.data.reviewLog, before.keys.reviewLog);
  ok(p.changed.length === 0 && p.extra === 0, `historique des révisions conservé (${after.data.reviewLog.length})${p.added.length ? `, champs ajoutés : ${p.added.join(', ')}` : ''}${p.changed.length ? ` ; différences : ${p.changed.slice(0, 5).join(', ')}` : ''}`);
}
{
  const p = preserved(before.data.settings, after.data.settings, 'key');
  ok(p.changed.length === 0, `réglages conservés (${before.data.settings.map((x) => x.key).join(', ')})${p.changed.length ? ` ; différences : ${p.changed.join(', ')}` : ''}`);
  const prog = (d) => d.data.settings.find((x) => x.key === 'studiedProgram')?.value;
  ok(same(prog(before), prog(after)), `programme étudié conservé (${prog(after)?.units?.length ?? 0} notions)`);
}
const cacheAfter = await page.evaluate(async () => caches.keys());
ok(cacheAfter.length === 1 && /^flashcards-ena-1\.3\.0-/.test(cacheAfter[0]) && cacheBefore.every((c) => !cacheAfter.includes(c)), `cache hors connexion : ${cacheBefore.join(', ')} remplacé par ${cacheAfter.join(', ')}`);
await page.getByRole('button', { name: /^30 min/ }).click();
await page.getByRole('button', { name: /Valider/ }).click();
await page.waitForTimeout(800);
const afterPrompt = await dump(page);
ok(!(await prompt.isVisible()) && same(afterPrompt.data.cards, after.data.cards), 'temps choisi : question fermée, cartes inchangées');
await page.goto(BASE + '#/more?p=app');
await page.waitForTimeout(600);
ok((await text(page)).includes('1.3.0'), 'version affichée : 1.3.0');
await page.goto(BASE + '#/library');
await page.waitForTimeout(800);
const nCards = before.data.cards.length;
const subjects = [...new Set(before.data.cards.map((c) => c.matiere))];
const libText = await text(page);
ok(subjects.every((m) => libText.includes(m)), `bibliothèque : matières affichées (${subjects.join(', ')})`);
const mf = await (await page.request.get(BASE + 'manifest.webmanifest')).json();
ok(mf.name === 'Flashcard' && mf.id === './' && mf.scope === './' && mf.start_url === './', 'manifeste : nom, id, scope et start_url inchangés');

// ---------- Hors connexion ----------
await ctx.setOffline(true);
await page.goto(BASE + '#/library');
await page.reload();
await page.waitForTimeout(1200);
ok((await text(page)).includes('Mes matières'), 'hors connexion : bibliothèque rechargée depuis le cache');
const logBefore = (await dump(page)).data.reviewLog.length;
await page.goto(BASE + '#/review');
await page.waitForTimeout(1000);
await page.locator('button.start-review').click();
await page.waitForTimeout(800);
const replace = page.getByRole('dialog').getByRole('button', { name: /Remplacer|Commencer|Lancer/ });
if (await replace.count()) {
  await replace.first().click();
  await page.waitForTimeout(800);
}
await page.waitForSelector('.run-bar', { timeout: 8000 });
const reveal = page.getByRole('button', { name: 'Voir la réponse' });
if (await reveal.count()) await reveal.click();
else {
  await page.locator('.options .option').first().click();
  await page.getByRole('button', { name: /^Valider/ }).click();
}
await page.waitForTimeout(500);
const good = page.getByRole('button', { name: /^Correct/ });
if (await good.count()) await good.first().click();
await page.waitForTimeout(1000);
const logAfter = (await dump(page)).data.reviewLog.length;
ok(logAfter >= logBefore + 1, `hors connexion : révision lancée et évaluation enregistrée (${logBefore} → ${logAfter} lignes d'historique)`);
await ctx.close();

// Fermeture complète puis réouverture sans réseau
ctx = await launch();
await ctx.setOffline(true);
page = ctx.pages()[0];
watch(page);
await page.goto(BASE);
await page.waitForTimeout(1500);
ok((await text(page)).includes('Révision du jour') || (await text(page)).includes('Réviser'), 'navigateur fermé puis rouvert hors connexion : accueil affiché');
await page.goto(BASE + '#/more?p=app');
await page.waitForTimeout(600);
ok((await text(page)).includes('1.3.0'), 'hors connexion : version 1.3.0');
const finalDump = await dump(page);
ok(finalDump.data.cards.length === nCards && finalDump.data.reviewLog.length === logAfter, 'données intactes après réouverture');
await ctx.close();
srv.kill();
ok(errors.length === 0, `aucune erreur de page (${errors.join(' | ')})`);
console.log(`${checks.filter(Boolean).length}/${checks.length}`);
process.exit(checks.every(Boolean) ? 0 : 1);
