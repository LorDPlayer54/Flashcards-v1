// Extraction des dessins des maquettes figées vers des modules TypeScript de l'application (chaînes SVG).
// Noël gourmand V10 : chaînes vectorielles du HTML figé. Réveillon V2 : les 19 fichiers ASSETS_SVG, complétés par
// les 4 dessins du HTML figé qui n'y sont pas exportés (2 marques, pause, jours révisés).
// Seule adaptation technique : un groupe animé qui porte déjà un attribut transform est enveloppé dans un groupe
// porteur de la classe d'animation, pour que l'animation CSS n'écrase pas sa position.
import { chromium } from 'playwright-core';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

// PAQUET : dossier FLASHCARD_LIVRAISON_UXUI_2026 (maquettes figées), servi sur BASE_MAQUETTES pour lire les HTML
const ROOT = process.env.PAQUET;
if (!ROOT) throw new Error('Indiquer le dossier des maquettes figées : PAQUET=…/FLASHCARD_LIVRAISON_UXUI_2026');
const BASE_MAQUETTES = process.env.BASE_MAQUETTES ?? 'http://127.0.0.1:8765/saison';
const OUT = process.argv[2] ?? new URL('../../src/theme/art', import.meta.url).pathname;
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true });

async function grab(url, fn) {
  const page = await browser.newPage();
  await page.goto(url);
  await page.waitForTimeout(300);
  const r = await page.evaluate(fn);
  await page.close();
  return r;
}

// Normalisation commune, exécutée dans le navigateur (DOMParser)
const normalizeSrc = `
(svg, label) => {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const root = doc.documentElement;
  if (root.nodeName !== 'svg') throw new Error('SVG invalide : ' + label);
  root.removeAttribute('role');
  root.removeAttribute('class');
  root.setAttribute('aria-hidden', 'true');
  root.setAttribute('focusable', 'false');
  if (!root.getAttribute('xmlns')) root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const animated = ['firework-burst', 'clock-float', 'floating-ribbon', 'glint', 'hanging', 'steam', 'sparkle-piece', 'firework-stars', 'confetti-stars', 'floaty'];
  for (const el of [...root.querySelectorAll('*')]) {
    const cls = (el.getAttribute('class') || '').split(/\\s+/).filter(Boolean);
    const anim = cls.filter((c) => animated.includes(c) || c === 'slow');
    if (!anim.length) continue;
    const prefixed = anim.map((c) => 'sa-' + c).join(' ');
    if (el.hasAttribute('transform')) {
      const g = doc.createElementNS('http://www.w3.org/2000/svg', 'g');
      g.setAttribute('class', prefixed);
      el.parentNode.insertBefore(g, el);
      g.appendChild(el);
      el.removeAttribute('class');
    } else el.setAttribute('class', prefixed);
  }
  // commentaires retirés (poids), espaces compactés
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_COMMENT);
  const comments = [];
  while (walker.nextNode()) comments.push(walker.currentNode);
  comments.forEach((c) => c.remove());
  return new XMLSerializer().serializeToString(root).replace(/\\s*\\n\\s*/g, ' ').replace(/>\\s+</g, '><');
}`;

const noel = await grab(`${BASE_MAQUETTES}/01_NOEL_GOURMAND_V10_FIGEE/Flashcard_NOEL_GOURMAND_V10_FIGEE_Interactive.html`, new Function(`
  const norm = ${normalizeSrc};
  const w = (body) => '<svg viewBox="0 0 44 44" xmlns="http://www.w3.org/2000/svg">' + body + '</svg>';
  const out = { nav: {}, marks: {} };
  for (const k of ['home', 'library', 'review', 'stats', 'more']) out.nav[k] = norm(w(navArt[k]), 'nav ' + k);
  for (const k of Object.keys(petitArt)) out.marks[k] = norm(w(petitArt[k]), 'mark ' + k);
  out.hero = norm(topFir, 'hero');
  out.bilan = norm(pastryBilan, 'bilan');
  out.pause = norm(art.mug, 'pause');
  out.qcm = norm(cookieTexture, 'qcm');
  out.open = norm(donutIcing, 'open');
  const m = home().match(/<i class="day-ribbon" aria-hidden="true">(<svg[\\s\\S]*?<\\/svg>)<\\/i>/);
  out.day = norm(m[1].replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" '), 'day');
  return out;
`));

const revPage = await grab(`${BASE_MAQUETTES}/02_REVEILLON_V2_FIGEE/Flashcard_REVEILLON_V2_FIGEE_Interactive.html`, new Function(`
  const norm = ${normalizeSrc};
  const w = (body) => '<svg viewBox="0 0 44 44" xmlns="http://www.w3.org/2000/svg">' + body + '</svg>';
  const out = { marks: {}, raw: {} };
  for (const k of ['truffle', 'marshmallow']) out.marks[k] = norm(w(REVEILLON_MARKS[k]), 'mark ' + k);
  out.pause = norm(art.mug, 'pause');
  const m = home().match(/<i class="day-ribbon" aria-hidden="true">(<svg[\\s\\S]*?<\\/svg>)<\\/i>/);
  out.day = norm(m[1].replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" '), 'day');
  // contrôle : les chaînes du HTML figé correspondent aux fichiers exportés
  for (const k of ['home', 'library', 'review', 'stats', 'more']) out.raw['nav-' + k] = norm(w(REVEILLON_NAV[k]), 'n');
  for (const k of ['biscuit', 'macaron', 'choc', 'cane', 'sweet', 'cookie', 'cupcake', 'ginger', 'donut', 'eclair']) out.raw['mark-' + k] = norm(w(REVEILLON_MARKS[k]), 'm');
  out.raw.hero = norm(reveillonHero, 'h');
  out.raw.bilan = norm(reveillonBilan, 'b');
  return out;
`));

// Réveillon : fichiers du dossier ASSETS_SVG
const A = `${ROOT}/02_REVEILLON_V2_FIGEE/ASSETS_SVG`;
const files = {
  'nav.home': '01_Accueil', 'nav.library': '02_Bibliotheque', 'nav.review': '03_Reviser', 'nav.stats': '04_Stats', 'nav.more': '05_Plus',
  'marks.biscuit': '06_Droit_public', 'marks.macaron': '07_Culture_generale', 'marks.choc': '08_Economie', 'marks.cane': '09_Anglais',
  'marks.sweet': '10_Finances_publiques', 'marks.cookie': '11_Raisonnement_numerique', 'marks.cupcake': '12_Raisonnement_logique',
  'marks.ginger': '13_Expression_ecrite', 'marks.donut': '14_Culture_numerique', 'marks.eclair': '15_Histoire_geographie',
  hero: '16_Bandeau_Accueil', bilan: '17_Illustration_Bilans', qcm: '18_Carte_QCM_Feux_Artifice', open: '19_Carte_Ouverte_Confettis',
};
const page = await browser.newPage();
const normFn = new Function('args', `const norm = ${normalizeSrc}; return norm(args[0], args[1]);`);
const rev = { nav: {}, marks: { ...revPage.marks }, pause: revPage.pause, day: revPage.day };
const mismatches = [];
for (const [key, file] of Object.entries(files)) {
  const src = readFileSync(`${A}/${file}.svg`, 'utf-8');
  const svg = await page.evaluate(normFn, [src, file]);
  const [a, b] = key.split('.');
  if (b) rev[a][b] = svg; else rev[a] = svg;
  const rawKey = a === 'nav' ? `nav-${b}` : a === 'marks' ? `mark-${b}` : a;
  if (revPage.raw[rawKey] && revPage.raw[rawKey].replace(/\s/g, '') !== svg.replace(/\s/g, '')) mismatches.push(file);
}
await browser.close();

const header = (name, src) => `// ${name} : dessins vectoriels repris des maquettes figées du 6 décembre 2026 (${src}).
// Fichier produit par docs/e2e/extract-art.mjs : ne pas modifier à la main. Couche purement visuelle.
import type { SeasonArt } from './types';

`;
const body = (o) => `export const ART: SeasonArt = ${JSON.stringify(o, null, 2)};\n`;
writeFileSync(`${OUT}/noel.ts`, header('Noël gourmand V10', 'HTML interactif figé') + body(noel));
writeFileSync(`${OUT}/reveillon.ts`, header('Réveillon V2', '19 fichiers ASSETS_SVG et HTML interactif figé') + body(rev));
console.log('Noël :', Object.keys(noel.marks).join(','), '| Réveillon :', Object.keys(rev.marks).join(','));
console.log('Écarts entre ASSETS_SVG et HTML figé :', mismatches.length ? mismatches.join(', ') : 'aucun');
for (const [n, o] of [['noel', noel], ['reveillon', rev]]) console.log(n, JSON.stringify(o).length, 'octets');
