// Lot E : calendrier des habillages saisonniers, jeux de dessins et réévaluation (couche purement visuelle).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { refreshThemeColor, SEASON_THEME_COLORS, THEME_COLORS } from '../settings/preferences';
import { ART as NOEL } from './art/noel';
import { ART as REVEILLON } from './art/reveillon';
import type { SeasonArt } from './art/types';
import { capYear, getSeason, SEASON_CALENDAR, SEASONS_EVERY_YEAR, seasonAt, seasonOfDay, watchSeason } from './season';
import { SUBJECT_MARKS, subjectMark, subjectMarkOf } from './SeasonArt';

describe('calendrier 2026/2027 (REGLES_CALENDRIER_ET_RETOUR_PAR_DEFAUT.md)', () => {
  it.each([
    [new Date(2026, 11, 29, 23, 59), 'noel'],
    [new Date(2026, 11, 30, 0, 0), 'reveillon'],
    [new Date(2026, 11, 31, 23, 59, 59), 'reveillon'],
    [new Date(2027, 0, 1, 0, 0), null],
    [new Date(2027, 0, 2, 12, 0), null],
  ])('%s → %s (exemples de la règle)', (d, want) => {
    expect(seasonAt(d)).toBe(want);
  });
  it('Noël gourmand du 1er au 29 décembre 2026, Réveillon les 30 et 31, défaut avant et après', () => {
    expect(seasonOfDay('2026-11-30')).toBeNull();
    expect(seasonOfDay('2026-12-01')).toBe('noel');
    expect(seasonOfDay('2026-12-07')).toBe('noel');
    expect(seasonOfDay('2026-12-29')).toBe('noel');
    expect(seasonOfDay('2026-12-30')).toBe('reveillon');
    expect(seasonOfDay('2026-12-31')).toBe('reveillon');
    expect(seasonOfDay('2027-01-01')).toBeNull();
  });
  it("pas de récurrence annuelle : décembre 2027 garde le thème par défaut", () => {
    expect(SEASONS_EVERY_YEAR).toBe(false);
    expect(seasonOfDay('2027-12-15')).toBeNull();
    expect(seasonOfDay('2027-12-30')).toBeNull();
    expect(seasonOfDay('2025-12-30')).toBeNull();
    expect(SEASON_CALENDAR.every((p) => p.from.startsWith('2026-12') && p.to.startsWith('2026-12'))).toBe(true);
  });
  it('reconduction annuelle prête si Al la décide (mêmes dates chaque année)', () => {
    expect(seasonOfDay('2027-12-15', true)).toBe('noel');
    expect(seasonOfDay('2027-12-30', true)).toBe('reveillon');
    expect(seasonOfDay('2028-01-01', true)).toBeNull();
    expect(seasonOfDay('2027-11-30', true)).toBeNull();
  });
  it('« Cap sur 2027. » les 30 et 31 décembre 2026', () => {
    expect(capYear(new Date(2026, 11, 30))).toBe(2027);
    expect(capYear(new Date(2026, 11, 31, 23, 59))).toBe(2027);
  });
});

describe('dessins repris des maquettes figées', () => {
  const sets: [string, SeasonArt][] = [
    ['Noël gourmand V10', NOEL],
    ['Réveillon V2', REVEILLON],
  ];
  it.each(sets)('%s : 5 icônes de navigation, 12 marques, 6 pièces, SVG inertes', (_n, art) => {
    expect(Object.keys(art.nav).sort()).toEqual(['home', 'library', 'more', 'review', 'stats']);
    expect(Object.keys(art.marks)).toHaveLength(12);
    const all = [...Object.values(art.nav), ...Object.values(art.marks), art.hero, art.bilan, art.pause, art.qcm, art.open, art.day];
    for (const svg of all) {
      expect(svg.startsWith('<svg')).toBe(true);
      expect(svg).toContain('aria-hidden="true"');
      expect(svg).not.toMatch(/<script|<foreignObject|\son[a-z]+=|href="(?!#)|url\((?!#)/i);
    }
  });
  it.each(sets)('%s : 10 icônes de matières distinctes', (_n, art) => {
    expect(new Set(SUBJECT_MARKS.map((k) => art.marks[k])).size).toBe(10);
  });
  it('Réveillon : aucune pâtisserie (les noms de clés hérités ne désignent pas le dessin)', () => {
    for (const k of ['cookie', 'donut', 'cupcake', 'biscuit'] as const) expect(REVEILLON.marks[k]).not.toBe(NOEL.marks[k]);
    expect(REVEILLON.qcm).not.toBe(NOEL.qcm);
    expect(REVEILLON.open).not.toBe(NOEL.open);
  });
  it('icône de matière : attribuée dans l’ordre de la bibliothèque, pas selon le nom', () => {
    expect(SUBJECT_MARKS).toHaveLength(10);
    expect(subjectMark(0)).toBe('biscuit');
    expect(subjectMark(9)).toBe('eclair');
    expect(subjectMark(10)).toBe('biscuit');
    const subjects = [{ label: 'Économie' }, { label: 'Anglais' }];
    expect(subjectMarkOf(subjects, 'Anglais')).toBe(subjectMark(1));
    expect(subjectMarkOf(subjects, 'Inconnue')).toBe('biscuit');
  });
});

describe('réévaluation : démarrage, retour au premier plan, changement de jour', () => {
  it('passe de Noël au Réveillon à minuit, puis au thème par défaut, sans recharger', async () => {
    let now = new Date(2026, 11, 29, 23, 59, 0);
    const timers: (() => void)[] = [];
    const target = new EventTarget();
    const stop = watchSeason({ now: () => now, targets: [target], setTimer: (fn) => timers.push(fn), clearTimer: () => undefined });
    await new Promise((r) => setTimeout(r, 30));
    expect(getSeason()).toBe('noel');
    now = new Date(2026, 11, 30, 0, 0, 1);
    timers.at(-1)!();
    await new Promise((r) => setTimeout(r, 30));
    expect(getSeason()).toBe('reveillon');
    // veille : aucun minuteur déclenché, la date avance ; le retour au premier plan suffit
    now = new Date(2027, 0, 1, 8, 0);
    target.dispatchEvent(new Event('visibilitychange'));
    await new Promise((r) => setTimeout(r, 30));
    expect(getSeason()).toBeNull();
    stop();
  });
});

describe('couleur de la barre du navigateur', () => {
  const fakeDoc = (season: string | undefined, theme: string | undefined) => {
    const metas = [
      { media: '(prefers-color-scheme: light)', content: '' },
      { media: '(prefers-color-scheme: dark)', content: '' },
    ];
    const dataset: Record<string, string> = {};
    if (season) dataset.season = season;
    if (theme) dataset.theme = theme;
    return { doc: { documentElement: { dataset }, querySelectorAll: () => metas } as unknown as Document, metas };
  };
  it('suit la saison et la préférence, et revient exactement aux couleurs par défaut', () => {
    let f = fakeDoc('noel', 'dark');
    refreshThemeColor(f.doc);
    expect(f.metas.map((m) => m.content)).toEqual([SEASON_THEME_COLORS.noel!.dark, SEASON_THEME_COLORS.noel!.dark]);
    f = fakeDoc('reveillon', undefined);
    refreshThemeColor(f.doc);
    expect(f.metas.map((m) => m.content)).toEqual([SEASON_THEME_COLORS.reveillon!.light, SEASON_THEME_COLORS.reveillon!.dark]);
    f = fakeDoc(undefined, undefined);
    refreshThemeColor(f.doc);
    expect(f.metas.map((m) => m.content)).toEqual([THEME_COLORS.light, THEME_COLORS.dark]);
  });
});

describe('couche purement visuelle', () => {
  it('le moteur de saison et ses composants ne lisent ni n’écrivent aucune donnée', () => {
    for (const f of ['season.ts', 'SeasonArt.tsx']) {
      const src = readFileSync(new URL(`./${f}`, import.meta.url), 'utf-8').replace(/^\s*\/\/.*$/gm, '');
      expect(src).not.toMatch(/indexedDB|localStorage|sessionStorage|storage\/|setSetting|getSetting/);
    }
  });
  it('le simulateur de date n’est chargé que par la version de revue', () => {
    const main = readFileSync(new URL('../main.tsx', import.meta.url), 'utf-8');
    for (const line of main.split('\n').filter((l) => l.includes('reviewPanel'))) expect(line).toMatch(/import\.meta\.env\.VITE_REVUE === '1'/);
  });
});
