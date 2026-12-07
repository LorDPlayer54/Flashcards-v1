// Lot E : habillages saisonniers (Noël gourmand V10, Réveillon V2) dans Chrome sans interface (simulation, pas un
// appareil réel). La date est simulée par l'horloge de Playwright (page.clock) : c'est la version PUBLIABLE qui est
// testée, sans simulateur de date. Prérequis : build servi sur BASE et sauvegarde fictive en JSON (DEMO).
// PARTIES (variable d'environnement, séparées par des virgules) : captures, matrice, seances, transitions
import { chromium } from 'playwright-core';
import { execSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';

const BASE = process.env.BASE ?? 'http://127.0.0.1:8765/app/index.html?v=lote';
const DEMO = process.env.DEMO ?? '/tmp/lotd-demo.json';
const OUT = process.env.OUT ?? '/tmp/capsE';
const PARTS = (process.env.PARTS ?? 'captures,matrice,seances,transitions').split(',');
const WIDTHS = (process.env.WIDTHS ?? '320,390,430').split(',').map(Number);
const SEASONS = (process.env.SEASONS ?? 'defaut,noel,reveillon').split(',');
const PROFILE = process.env.PROFILE ?? '/tmp/pw-lote';
mkdirSync(OUT, { recursive: true });
execSync(`rm -rf ${PROFILE}`);

const DATES = { defaut: '2027-01-02T18:30:00', noel: '2026-12-24T18:30:00', reveillon: '2026-12-30T18:30:00' };
const checks = [];
const ok = (cond, label) => {
  checks.push([Boolean(cond), label]);
  console.log(cond ? 'OK     ' : 'ÉCHEC  ', label);
};

const ctx = await chromium.launchPersistentContext(PROFILE, { executablePath: process.env.CHROME ?? '/usr/bin/google-chrome', headless: true, serviceWorkers: 'block', viewport: { width: 390, height: 844 }, locale: 'fr-FR', timezoneId: 'Africa/Abidjan' });
const page = ctx.pages()[0] ?? (await ctx.newPage());
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('dialog', (d) => d.accept());
await page.clock.install({ time: new Date(DATES.noel) });

const go = async (route, wait = 700) => {
  await page.goto(`${BASE}&r=${Math.random()}${route}`);
  await page.waitForTimeout(wait);
};
const season = () => page.evaluate(() => document.documentElement.dataset.season ?? null);
const idb = (fn, arg) =>
  page.evaluate(
    ([src, a]) =>
      new Promise((res, rej) => {
        const r = indexedDB.open('flashcards-ena');
        r.onerror = () => rej(r.error);
        r.onsuccess = () => {
          const db = r.result;
          // eslint-disable-next-line no-new-func
          Promise.resolve(new Function('db', 'a', src)(db, a)).then((v) => {
            db.close();
            res(v);
          }, rej);
        };
      }),
    [fn, arg],
  );
const counts = () =>
  idb(`return Promise.all(['cards','collections','sessions','settings','reviewStates','reviewLog'].map((s) => new Promise((res) => { const q = db.transaction(s).objectStore(s).count(); q.onsuccess = () => res(s + ':' + q.result); }))).then((x) => x.join(' '));`);
/** Empreinte du contenu complet des 6 magasins de données (pas seulement le nombre d'enregistrements) */
const snapshot = () =>
  idb(`return Promise.all(['cards','collections','sessions','settings','reviewStates','reviewLog'].map((s) => new Promise((res) => { const q = db.transaction(s).objectStore(s).getAll(); q.onsuccess = () => res(JSON.stringify(q.result)); }))).then((x) => { const t = x.join('|'); let h = 0; for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return t.length + ':' + h; });`);
const setting = (key) => idb(`return new Promise((res) => { const q = db.transaction('settings').objectStore('settings').get(a); q.onsuccess = () => res(JSON.stringify(q.result?.value ?? null)); });`, key);
async function setAppearance(theme) {
  // même écriture que l'écran Affichage : réglage enregistré et copie locale lue avant le premier affichage
  await idb(`return new Promise((res) => { const tx = db.transaction('settings', 'readwrite'); tx.objectStore('settings').put({ key: 'appearance', value: { theme: a, text: 'normal' } }); tx.oncomplete = () => res(true); });`, theme);
  await page.evaluate((t) => localStorage.setItem('flashcards-ena:appearance', JSON.stringify({ theme: t, text: 'normal' })), theme);
}
async function useDate(name) {
  await page.clock.setSystemTime(new Date(DATES[name] ?? name));
}
/** Jours révisés de la semaine simulée : les 3 jours précédant « aujourd'hui » (comme les maquettes) */
async function markReviewedDays(n = 3) {
  await idb(`return new Promise((res) => {
    const tx = db.transaction(['reviewLog', 'cards'], 'readwrite');
    tx.objectStore('cards').getAllKeys().onsuccess = (e) => {
      const ids = e.target.result; const now = new Date();
      for (let k = 1; k <= a; k++) {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - k, 12);
        const day = d.toLocaleDateString('sv-SE');
        tx.objectStore('reviewLog').put({ logId: 'lote-' + day, cardId: ids[k % ids.length], sessionId: 'lote', at: d.toISOString(), day, rating: 'good', repeat: false, intervalDays: 3, dueDay: day });
      }
    };
    tx.oncomplete = () => res(true);
  });`, n);
}
const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

// ---------- Données fictives ----------
await page.goto(BASE);
await page.getByText('Combien de temps voulez-vous réviser par jour ?').waitFor();
await page.getByRole('button', { name: /^30 min/ }).click();
await page.getByRole('button', { name: /Valider/ }).click();
await go('#/restore');
await page.setInputFiles('input[type=file]', DEMO);
await page.getByText('2. Contenu de la sauvegarde').waitFor();
await page.getByRole('button', { name: 'Remplacer mes données par cette sauvegarde' }).click();
await page.waitForTimeout(2500);
// la page se recharge après la restauration : attendre la question du temps de révision si elle doit revenir
await page.getByText('Combien de temps voulez-vous réviser par jour ?').waitFor({ timeout: 6000 }).catch(() => undefined);
if (await page.getByText('Combien de temps voulez-vous réviser par jour ?').isVisible()) {
  await page.getByRole('button', { name: /^30 min/ }).click();
  await page.getByRole('button', { name: /Valider/ }).click();
}

const SCREENS = { home: '#/', library: '#/library', review: '#/review', testsetup: '#/test/setup', stats: '#/stats', plus: '#/more', appearance: '#/more?p=appearance', import: '#/more?p=import', search: '#/search', labels: '#/labels', program: '#/program', restore: '#/restore', backup: '#/more?p=backup' };

// ---------- Captures des écrans principaux : avant (thème par défaut) et après (chaque saison) ----------
if (PARTS.includes('captures')) {
  for (const name of SEASONS) {
    await useDate(name);
    await markReviewedDays(3);
    for (const scheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const w of WIDTHS) {
        await page.setViewportSize({ width: w, height: 844 });
        for (const [screen, route] of Object.entries(SCREENS)) {
          if (w !== 390 && !['home', 'library', 'stats', 'plus', 'review', 'testsetup'].includes(screen)) continue;
          await go(route);
          const s = await season();
          if (s !== (name === 'defaut' ? null : name)) ok(false, `${name} ${screen} : saison ${s}`);
          const ov = await overflow();
          if (ov > 0) ok(false, `${name} ${screen} ${w}px ${scheme} : débordement horizontal de ${ov} px`);
          await page.screenshot({ path: `${OUT}/${name}-${screen}-${w}-${scheme === 'dark' ? 'nuit' : 'jour'}.png`, fullPage: screen !== 'home' });
          if (screen === 'home') await page.screenshot({ path: `${OUT}/${name}-${screen}-full-${w}-${scheme === 'dark' ? 'nuit' : 'jour'}.png`, fullPage: true });
        }
      }
    }
  }
  ok(true, 'Captures des écrans principaux produites (avant / après, 3 largeurs, jour et nuit)');
}

// ---------- Matrice : jour / nuit réglés dans l'application ET par le téléphone, 320 / 390 / 430 ----------
if (PARTS.includes('matrice')) {
  const EXPECT = { noel: { light: 'rgb(251, 247, 241)', dark: 'rgb(25, 21, 30)' }, reveillon: { light: 'rgb(249, 248, 246)', dark: 'rgb(16, 24, 39)' }, defaut: { light: 'rgb(248, 247, 243)', dark: 'rgb(23, 31, 28)' } };
  const MODES = [
    ['Auto, téléphone clair', 'system', 'light', 'light'],
    ['Auto, téléphone sombre', 'system', 'dark', 'dark'],
    ['Clair choisi, téléphone sombre', 'light', 'dark', 'light'],
    ['Sombre choisi, téléphone clair', 'dark', 'light', 'dark'],
  ];
  for (const name of ['noel', 'reveillon', 'defaut']) {
    await useDate(name);
    for (const [label, theme, system, effective] of MODES) {
      await setAppearance(theme);
      await page.emulateMedia({ colorScheme: system });
      let bad = [];
      for (const w of WIDTHS) {
        await page.setViewportSize({ width: w, height: 844 });
        for (const route of ['#/', '#/library', '#/review', '#/test/setup', '#/stats', '#/more']) {
          await go(route, 500);
          const info = await page.evaluate(() => ({ bg: getComputedStyle(document.body).backgroundColor, season: document.documentElement.dataset.season ?? null, theme: document.documentElement.dataset.theme ?? 'system', nav: document.querySelectorAll('.bottom-nav .s-nav').length, art: document.querySelectorAll('.s-art').length, navH: Math.round(document.querySelector('.bottom-nav')?.getBoundingClientRect().height ?? 0), icon: Math.round(document.querySelector('.bottom-nav .s-nav')?.getBoundingClientRect().width ?? 0) }));
          const ov = await overflow();
          const wantSeason = name === 'defaut' ? null : name;
          if (info.season !== wantSeason) bad.push(`${route}@${w} saison ${info.season}`);
          if (info.bg !== EXPECT[name][effective]) bad.push(`${route}@${w} fond ${info.bg}`);
          if (info.theme !== theme) bad.push(`${route}@${w} préférence ${info.theme}`);
          if (ov > 0) bad.push(`${route}@${w} débordement ${ov}px`);
          if (wantSeason && (info.nav !== 5 || info.icon !== (w <= 350 ? 30 : 33))) bad.push(`${route}@${w} icônes ${info.nav} × ${info.icon}px`);
          if (!wantSeason && (info.nav !== 0 || info.art !== 0)) bad.push(`${route}@${w} décor résiduel (${info.art})`);
          if (info.navH !== 64) bad.push(`${route}@${w} navigation ${info.navH}px`);
        }
      }
      ok(bad.length === 0, `Matrice ${name} · ${label} : 6 écrans × ${WIDTHS.join('/')} px, fond ${EXPECT[name][effective]}, préférence intacte${bad.length ? ' — ' + bad.slice(0, 4).join(' ; ') : ''}`);
    }
    await setAppearance('system');
  }
}

// ---------- Séances : QCM, question ouverte, pause, correction, fiche, bilans ----------
async function startTest({ format, count = '10', end = false, timer = false }) {
  await go('#/test/setup?n=root');
  await page.click(`.segmented[aria-label="Type de questions"] button:text-is("${format}")`);
  await page.click(`.segmented[aria-label="Nombre de cartes"] button:text-is("${count}")`);
  // les réglages du test précédent sont repris : le chronomètre est mis dans l'état voulu
  const sw = page.getByRole('switch', { name: 'Activer le chronomètre' });
  if ((await sw.getAttribute('aria-checked')) !== String(timer)) await sw.click();
  // ordre de la bibliothèque : mêmes cartes d'une exécution à l'autre (comparaison avant / après au pixel près)
  const rnd = page.getByRole('switch', { name: 'Ordre aléatoire' });
  if ((await rnd.count()) && (await rnd.getAttribute('aria-checked')) === 'true') await rnd.click();
  await page.click(`.segmented button:text-is("${end ? 'À la fin du test' : 'Après chaque question'}")`).catch(() => undefined);
  await page.click('.action-bar button');
  await page.waitForSelector('.run-bar');
  await page.waitForTimeout(400);
}
async function finish() {
  const direct = page.locator('.run-progress ~ button:text-is("Terminer"), header button:text-is("Terminer")').first();
  if (await direct.count()) await direct.click();
  else {
    await page.getByRole('button', { name: 'Mettre le test en pause' }).click();
    await page.getByRole('button', { name: 'Terminer le test' }).click();
  }
}
const SEANCE_WIDTHS = (process.env.SEANCE_WIDTHS ?? '390').split(',').map(Number);
if (PARTS.includes('seances')) {
  for (const sw of SEANCE_WIDTHS) for (const name of SEASONS) {
    await useDate(name);
    for (const scheme of ['light', 'dark']) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width: sw, height: 844 });
      const tag = `${name}-%s-${sw}-${scheme === 'dark' ? 'nuit' : 'jour'}`;
      const shot = async (what) => {
        const ov = await overflow();
        if (ov > 0) ok(false, `${name} ${what} ${sw}px ${scheme} : débordement horizontal de ${ov} px`);
        await page.screenshot({ path: `${OUT}/${tag.replace('%s', what)}.png`, fullPage: true });
      };
      // QCM : question, réponse choisie, correction
      await startTest({ format: 'QCM', timer: true });
      await shot('qcm');
      const deco = await page.evaluate(() => ({ decor: document.querySelectorAll('.question-card .s-card-decor').length, pe: getComputedStyle(document.querySelector('.question-card .s-card-decor') ?? document.body).pointerEvents, options: document.querySelectorAll('.options .option').length }));
      if (name !== 'defaut') ok(deco.decor === 1 && deco.pe === 'none' && deco.options >= 2, `${name} ${scheme} ${sw}px : décor du QCM dans la bulle, sans interaction (${JSON.stringify(deco)})`);
      else ok(deco.decor === 0, `défaut ${scheme} ${sw}px : aucun décor de carte`);
      await page.locator('.options .option').nth(1).click();
      await page.click('text=Valider');
      await page.waitForTimeout(400);
      await shot('qcm-corrige');
      // Pause
      await page.getByRole('button', { name: 'Mettre le test en pause' }).click();
      await page.waitForTimeout(300);
      await shot('pause');
      await page.getByRole('button', { name: 'Terminer le test' }).click();
      await page.waitForSelector('.sum-hero');
      await page.waitForTimeout(400);
      await shot('bilan-test');
      // Question ouverte : réponse révélée
      await startTest({ format: 'Ouvertes' });
      await shot('ouverte');
      await page.click('text=Voir la réponse');
      await page.waitForTimeout(300);
      await shot('ouverte-revelee');
      await finish();
      await page.waitForSelector('.sum-hero');
      // Correction en fin de test
      await startTest({ format: 'Mélange', end: true });
      for (let i = 0; i < 2; i++) {
        if (await page.locator('.options .option').count()) { await page.locator('.options .option').first().click(); }
        const next = page.locator('.action-bar button').first();
        await next.click();
        await page.waitForTimeout(350);
      }
      await finish();
      await page.waitForTimeout(800);
      if (await page.locator('.correction-item').count()) await shot('correction');
      // Fiche de carte
      const cardId = await idb(`return new Promise((res) => { const q = db.transaction('cards').objectStore('cards').getAllKeys(); q.onsuccess = () => res(q.result[0]); });`);
      await go(`#/card/${encodeURIComponent(cardId)}`);
      await shot('fiche');
      // Bilan de révision
      await go('#/review');
      const startReview = page.locator('.action-bar button, .btn.primary').filter({ hasText: /Commencer/ }).first();
      if (await startReview.count()) {
        await startReview.click();
        await page.waitForSelector('.run-bar');
        await page.waitForTimeout(300);
        await shot('revision');
        await finish();
        await page.waitForSelector('.sum-hero');
        await page.waitForTimeout(400);
        await shot('bilan-revision');
      }
    }
  }
  ok(true, 'Captures des séances produites (QCM, correction, pause, bilans, question ouverte, fiche)');
}

// ---------- Transitions du calendrier ----------
if (PARTS.includes('transitions')) {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.setViewportSize({ width: 390, height: 844 });
  await setAppearance('system');
  const before = await counts();
  const printBefore = await snapshot();
  const appearanceBefore = await setting('appearance');
  const LAUNCH = [
    ['2026-11-30T12:00:00', null],
    ['2026-12-01T00:00:00', 'noel'],
    ['2026-12-29T23:59:00', 'noel'],
    ['2026-12-30T00:00:00', 'reveillon'],
    ['2026-12-31T23:59:00', 'reveillon'],
    ['2027-01-01T00:00:00', null],
    ['2027-01-02T12:00:00', null],
    ['2027-12-24T12:00:00', null],
  ];
  for (const [d, want] of LAUNCH) {
    await useDate(d);
    await go('#/');
    ok((await season()) === want, `Lancement le ${d.replace('T', ' ').slice(0, 16)} : ${want ?? 'thème par défaut'}`);
  }
  // Application restée ouverte : passage de minuit (minuteur du changement de jour)
  for (const [d, from, to] of [['2026-12-29T23:59:00', 'noel', 'reveillon'], ['2026-12-31T23:59:00', 'reveillon', null]]) {
    await useDate(d);
    await go('#/');
    const s0 = await season();
    await page.clock.fastForward(62_000);
    await page.waitForTimeout(600);
    const s1 = await season();
    const art = await page.evaluate(() => document.querySelectorAll('.s-art').length);
    ok(s0 === from && s1 === to && (to !== null || art === 0), `Application ouverte au passage de minuit après le ${d.slice(0, 10)} : ${from} puis ${to ?? 'thème par défaut'}${to === null ? `, ${art} décor résiduel` : ''}`);
  }
  // Mise en veille puis reprise (minuteurs suspendus) : réévaluation au retour au premier plan
  for (const [d, after, to] of [['2026-12-29T22:00:00', '2026-12-30T07:00:00', 'reveillon'], ['2026-12-31T22:00:00', '2027-01-01T08:00:00', null]]) {
    await useDate(d);
    await go('#/');
    await page.clock.setSystemTime(new Date(after)); // aucun minuteur déclenché
    const stale = await season();
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await page.waitForTimeout(600);
    ok((await season()) === to && stale !== to, `Reprise après veille (${d.slice(5, 16)} → ${after.slice(5, 16)}) : ${to ?? 'thème par défaut'}`);
  }
  // Données et préférence d'apparence intactes après 8 lancements, 2 passages de minuit et 2 reprises
  const afterTransitions = await counts();
  const printAfter = await snapshot();
  ok(afterTransitions === before && printAfter === printBefore, `Données intactes après les transitions : mêmes enregistrements et même contenu (${afterTransitions} ; empreinte ${printAfter})`);
  // Séance en cours au passage de minuit : question, réponse choisie et progression conservées
  await useDate('2026-12-31T23:59:00');
  await startTest({ format: 'QCM' });
  await page.locator('.options .option').nth(2).click();
  const runBefore = await page.evaluate(() => ({ count: document.querySelector('.run-count')?.textContent, q: document.querySelector('.question-card .question')?.textContent, sel: document.querySelector('.options .option.selected')?.textContent, url: location.hash }));
  await page.clock.fastForward(62_000);
  await page.waitForTimeout(600);
  const runAfter = await page.evaluate(() => ({ count: document.querySelector('.run-count')?.textContent, q: document.querySelector('.question-card .question')?.textContent, sel: document.querySelector('.options .option.selected')?.textContent, url: location.hash }));
  ok((await season()) === null && JSON.stringify(runBefore) === JSON.stringify(runAfter), `Séance ouverte au 1er janvier 00:00 : thème par défaut, question et choix inchangés (${runAfter.count})`);
  await page.click('text=Valider');
  await page.waitForTimeout(400);
  ok((await page.locator('.verdict').count()) === 1, 'Séance : la réponse choisie avant minuit est validée normalement après');
  ok((await setting('appearance')) === appearanceBefore, `Préférence d'apparence inchangée par les transitions (${appearanceBefore})`);
  // Mouvement réduit : aucune animation décorative
  await useDate('reveillon');
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await go('#/');
  const anims = await page.evaluate(() => document.getAnimations().length);
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await go('#/');
  const animsOn = await page.evaluate(() => document.getAnimations().length);
  ok(anims === 0 && animsOn > 0, `Réduction des animations du système : ${anims} animation (sinon ${animsOn})`);
  // Aucune écriture saisonnière dans IndexedDB ni dans le stockage local
  const keys = await page.evaluate(() => Object.keys(localStorage).join(','));
  ok(!/season|saison|revue/i.test(keys), `Stockage local sans clé saisonnière (${keys})`);
}

ok(errors.length === 0, `Aucune erreur de page (${errors.length})`);
await ctx.close();
const failed = checks.filter(([c]) => !c).length;
console.log(`\n${checks.length - failed}/${checks.length} contrôles réussis`);
process.exit(failed ? 1 : 0);
