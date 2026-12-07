// v1.3 (lot A, décembre 2026) : temps de révision par jour, ordre de remplissage, reprises dans le temps du jour,
// règles P2/P4, révision anticipée, tests libres sur cartes jamais révisées, historique par notion, accélération
// selon la maîtrise de la notion et son contrôle automatique, migration v4 et restauration.
import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { describe, expect, it } from 'vitest';
import type { CardMeta, TestSession } from '../domain/types';
import { buildCards } from '../imports/buildCards';
import { openFlashcardsDb, type DB } from '../storage/db';
import * as repo from '../storage/repo';
import { buildBackup } from '../backup/export';
import { backupChecksum, parseBackup } from '../backup/archive';
import { restoreBackup } from '../backup/restore';
import { ROOT_ID } from '../taxonomy/tree';
import { advance, createSession, fitToToday, gradeMcq, recordAnswer, selfEvaluate, summarize } from '../tests/session';
import { SessionController } from '../tests/sessionController';
import { previewPlan } from '../tests/dayPlan';
import { startReviewAllStudied, studyAll } from '../tests/studyAll';
import {
  ACCEL_CONTROL,
  ACCEL_OUTCOMES_KEY,
  applyDecision,
  asSecondSuccess,
  chooseTarget,
  emptySamples,
  isFirstSeries,
  isProbe,
  levelAllowed,
  notionEvidence,
  notionLevel,
  outcomeOf,
  parseSamples,
  pushOutcome,
  retentionOf,
  type AccelSamples,
  type HistoryEntry,
} from './acceleration';
import { dailyMinutesError, formatMinutes, parseDailyMinutes } from './dailyTime';
import { BIG_BACKLOG_FACTOR, freeTestInfo, MIN_NEW_PER_DAY, planDay } from './queue';
import { addDays, applyRating, applyRevision, type ReviewLogEntry, type ReviewState } from './schedule';

const D = '2026-12-10';
const NOW = `${D}T09:00:00.000Z`;

const meta = (id: string, matiere = 'M', notion = 'N1'): CardMeta => ({ cardId: id, collectionId: 'col', matiere, theme: 'T', notion, formatQuestion: 'open', sourceRow: 1 }) as CardMeta;
const st = (cardId: string, dueDay: string, extra: Partial<ReviewState> = {}): ReviewState => ({
  cardId,
  status: 'review',
  reviewCount: 2,
  lapses: 0,
  successStreak: 2,
  lastRating: 'good',
  intervalDays: 7,
  firstReviewedDay: '2026-11-01',
  lastReviewedAt: `${addDays(dueDay, -7)}T09:00:00.000Z`,
  lastReviewedDay: addDays(dueDay, -7),
  dueDay,
  ...extra,
});
const day = (dailyMinutes: number, remaining = dailyMinutes, newToday = 0) => ({ dailyMinutes, remaining, newToday });

// ---------- Réglage du temps ----------

describe('temps de révision par jour', () => {
  it('valeurs admises, saisie libre, affichage', () => {
    expect(parseDailyMinutes(undefined)).toBeNull();
    expect(parseDailyMinutes(45)).toBe(45);
    expect(parseDailyMinutes(4)).toBeNull();
    expect(parseDailyMinutes(241)).toBeNull();
    expect(parseDailyMinutes(30.5)).toBeNull();
    expect(dailyMinutesError(5)).toBeNull();
    expect(dailyMinutesError(0)).not.toBeNull();
    expect(formatMinutes(45)).toBe('45 minutes');
    expect(formatMinutes(60)).toBe('1 h');
    expect(formatMinutes(90)).toBe('1 h 30');
    expect(formatMinutes(1)).toBe('1 minute');
  });
});

// ---------- Composition de la séance ----------

describe('planDay : le temps du jour est rempli, ni moins ni plus', () => {
  const fresh = Array.from({ length: 30 }, (_, i) => meta(`f${i}`, i % 2 ? 'A' : 'B', `N${i % 10}`));

  it('bibliothèque neuve : autant de cartes que de minutes', () => {
    const p = planDay(fresh, new Map(), D, day(20));
    expect(p.queue).toHaveLength(20);
    expect(p.slack).toBe(0);
    expect(p.protect).toHaveLength(MIN_NEW_PER_DAY);
  });

  it('dues d’abord (les plus anciennes), minimum de nouvelles protégé, puis nouvelles ; jamais plus que le temps', () => {
    const due = Array.from({ length: 12 }, (_, i) => meta(`d${i}`, 'A', 'D'));
    const states = new Map(due.map((m, i) => [m.cardId, st(m.cardId, addDays(D, -i))] as const));
    const p = planDay([...due, ...fresh], states, D, day(10));
    expect(p.queue).toHaveLength(10);
    expect(p.fresh).toHaveLength(MIN_NEW_PER_DAY); // minimum quotidien, même quand les dues remplissent le temps
    expect(p.due).toHaveLength(7);
    expect(p.dueDeferred).toBe(5);
    expect(p.due[0]).toBe('d11'); // la plus ancienne
    expect(p.queue.slice(0, 7)).toEqual(p.due); // présentation : dues puis nouvelles
    expect(p.protect).toEqual(p.fresh);
  });

  it('le minimum est déjà atteint aujourd’hui : les dues passent avant', () => {
    const due = Array.from({ length: 12 }, (_, i) => meta(`d${i}`, 'A', 'D'));
    const states = new Map(due.map((m) => [m.cardId, st(m.cardId, D)] as const));
    const p = planDay([...due, ...fresh], states, D, day(10, 10, MIN_NEW_PER_DAY));
    expect(p.due).toHaveLength(10);
    expect(p.fresh).toEqual([]);
  });

  it('gros rattrapage (dues > 2 × temps du jour) : minimum suspendu', () => {
    const due = Array.from({ length: 25 }, (_, i) => meta(`d${i}`, 'A', 'D'));
    const states = new Map(due.map((m) => [m.cardId, st(m.cardId, D)] as const));
    expect(25).toBeGreaterThan(BIG_BACKLOG_FACTOR * 10);
    const p = planDay([...due, ...fresh], states, D, day(10));
    expect(p.fresh).toEqual([]);
    expect(p.due).toHaveLength(10);
  });

  it('cartes proches de leur échéance revues en avance, puis révisions anticipées seulement sans nouvelle carte', () => {
    const cards = [meta('w'), meta('l1'), meta('l2'), meta('t')];
    const states = new Map<string, ReviewState>([
      ['w', st('w', addDays(D, 1), { intervalDays: 7, lastReviewedDay: addDays(D, -6) })], // fenêtre d'échéance (1 jour avant)
      ['l1', st('l1', addDays(D, 20), { intervalDays: 30, lastReviewedDay: addDays(D, -10) })],
      ['l2', st('l2', addDays(D, 10), { intervalDays: 30, lastReviewedDay: addDays(D, -20) })],
      ['t', st('t', addDays(D, 3), { intervalDays: 3, lastReviewedDay: D })], // déjà revue aujourd'hui
    ]);
    const p = planDay(cards, states, D, day(10));
    expect(p.soon).toEqual(['w']);
    expect(p.early).toEqual(['l2', 'l1']); // la plus proche de son échéance d'abord ; jamais une carte revue aujourd'hui
    expect(p.slack).toBe(7);
    // Avec des nouvelles cartes disponibles : pas de révision anticipée hors fenêtre
    const withFresh = planDay([...cards, ...fresh], states, D, day(10));
    expect(withFresh.early).toEqual([]);
    expect(withFresh.queue).toHaveLength(10);
  });

  it('temps du jour fait : file vide', () => {
    expect(planDay(fresh, new Map(), D, day(45, 0)).queue).toEqual([]);
  });

  it('nouvelles cartes : celles ratées en test libre d’abord, puis la première carte de chaque notion jamais vue', () => {
    const cards = [meta('a1', 'A', 'N1'), meta('a2', 'A', 'N1'), meta('a3', 'A', 'N2'), meta('b1', 'B', 'N3'), meta('x', 'B', 'N3')];
    const states = new Map<string, ReviewState>();
    const p = planDay(cards, states, D, { ...day(3), freeFailed: new Set(['x']) });
    // x (ratée en test libre), puis la première carte des notions jamais vues, matières alternées (A, B, A)
    expect(p.fresh).toEqual(['x', 'a1', 'b1']);
  });
});

describe('freeTestInfo : ce que les tests libres apprennent des cartes jamais révisées', () => {
  const e = (cardId: string, at: string, rating: ReviewLogEntry['rating']) => ({ cardId, at: `${at}T10:00:00.000Z`, day: at, rating, mode: 'libre' as const });
  it('dernière réponse : ratée → prioritaire ; juste un jour précédent → première bonne réponse', () => {
    const info = freeTestInfo([e('a', addDays(D, -2), 'good'), e('a', addDays(D, -1), 'again'), e('b', addDays(D, -1), 'good'), e('c', D, 'good'), e('s', addDays(D, -1), 'good')], (id) => id === 's', D);
    expect([...info.failed]).toEqual(['a']);
    expect([...info.successBefore]).toEqual(['b']); // c : réussie aujourd'hui seulement ; s : carte déjà en révision
  });
});

// ---------- Reprises et temps du jour (correction B1) ----------

describe('fitToToday : la révision tient dans le temps encore disponible (1 minute par passage, reprises comprises)', () => {
  const mk = (ids: string[], protect?: string[]): TestSession => ({
    ...createSession({ kind: 'node', nodeId: ROOT_ID }, 'R', { count: null, format: 'all', order: 'library' }, ids, NOW, 'revision'),
    fit: protect ? { protect } : {},
  });
  /** a ratée (reprise prévue), carte affichée : b */
  const afterMiss = (ids: string[], protect?: string[]) => advance(recordAnswer(mk(ids, protect), 'a', selfEvaluate('again', NOW)), NOW);

  it('une reprise compte comme un passage : la dernière carte non vue et non protégée est retirée', () => {
    const s = afterMiss(['a', 'b', 'c', 'd', 'e'], ['e']);
    expect(s.repeatIds).toEqual(['a']); // la reprise est toujours ajoutée ; l'ajustement se fait à l'enregistrement
    // 5 minutes, 1 passage fait : 4 passages possibles pour b, c, d, e et la reprise de a
    const f = fitToToday(s, 4, NOW);
    expect(f.cardIds).toEqual(['a', 'b', 'c', 'e']);
    expect(f.repeatIds).toEqual(['a']);
    expect(fitToToday(s, 5, NOW)).toBe(s); // assez de temps : séance inchangée
  });

  it('ordre de retrait : non vues non protégées, non vues protégées, reprises en attente', () => {
    const s = afterMiss(['a', 'b', 'c', 'd'], ['d']); // restent : b (affichée), c, d, reprise de a
    expect(fitToToday(s, 3, NOW).cardIds).toEqual(['a', 'b', 'd']);
    expect(fitToToday(s, 2, NOW).cardIds).toEqual(['a', 'b']);
    const one = fitToToday(s, 1, NOW);
    expect(one).toMatchObject({ cardIds: ['a', 'b'], repeatIds: [], status: 'in_progress' });
  });

  it('temps déjà utilisé : la révision du jour prend fin, réponses conservées, bilan cohérent', () => {
    const s = afterMiss(['a', 'b', 'c']);
    const end = fitToToday(s, 0, NOW);
    expect(end).toMatchObject({ status: 'finished', cardIds: ['a'], repeatIds: [], currentIndex: 0, answers: s.answers });
    expect(summarize(end)).toMatchObject({ total: 1, answered: 1, notAnswered: 0, repeats: { planned: 0, done: 0 } });
    expect(fitToToday(mk(['a', 'b']), 0, NOW).status).toBe('abandoned'); // aucune réponse : séance abandonnée
  });

  it('carte affichée déjà commencée (QCM juste pas encore noté) : jamais retirée', () => {
    const q = { formatQuestion: 'mcq' as const, correctOptionId: 'o1' };
    const s = recordAnswer(mk(['a', 'b']), 'a', gradeMcq(q, 'o1', NOW, 'revision'));
    const f = fitToToday(s, 0, NOW);
    expect(f).toMatchObject({ status: 'in_progress', cardIds: ['a'], currentIndex: 0 });
  });

  it('test libre, séance terminée : inchangés', () => {
    const libre = createSession({ kind: 'node', nodeId: ROOT_ID }, 'T', { count: null, format: 'all', order: 'library' }, ['a', 'b'], NOW, 'libre');
    expect(fitToToday(libre, 0, NOW)).toBe(libre);
    const done = { ...mk(['a']), status: 'finished' as const };
    expect(fitToToday(done, 0, NOW)).toBe(done);
  });
});

// ---------- Règles de mémorisation ----------

describe('P4 et révision anticipée', () => {
  it('P4 : une réussite tardive prend le palier du temps réellement tenu', () => {
    const prev = st('c', addDays(D, -40), { intervalDays: 7, successStreak: 2, lastReviewedDay: addDays(D, -47) });
    expect(applyRating(prev, 'c', 'good', D, NOW)).toMatchObject({ intervalDays: 30, successStreak: 4 }); // 47 jours tenus ≥ 30
    expect(applyRating(prev, 'c', 'again', D, NOW)).toMatchObject({ intervalDays: 1 });
  });
  it('révision anticipée hors fenêtre : réussite sans effet sur le calendrier ; échec normal', () => {
    const prev = st('c', addDays(D, 20), { intervalDays: 30 });
    const ok = applyRevision(prev, 'c', 'good', D, NOW);
    expect(ok).toMatchObject({ dueDay: prev.dueDay, intervalDays: 30, successStreak: prev.successStreak, reviewCount: prev.reviewCount + 1, lastReviewedDay: D });
    expect(applyRevision(prev, 'c', 'again', D, NOW)).toMatchObject({ dueDay: addDays(D, 1), lapses: 1 });
  });
});

// ---------- Accélération ----------

/** Historique d'une carte : [décalage en jours par rapport à D, note, options] */
const hist = (cardId: string, items: [number, HistoryEntry['rating'], Partial<HistoryEntry>?][]): HistoryEntry[] =>
  items.map(([off, rating, extra]) => ({ cardId, day: addDays(D, off), at: `${addDays(D, off)}T09:00:00.000Z`, rating, repeat: false, ...extra }));

describe('preuves de rétention d’une carte (correction B2)', () => {
  it('palier gagné au rythme normal (réussites rejouées, P4 compris) ; tenu tant qu’aucun échec ne l’a fait perdre', () => {
    const none = { worked14: false, held14: false, worked30: false, held30: false };
    expect(retentionOf(hist('a', [[-10, 'good'], [-7, 'good']]))).toEqual(none); // 7 jours gagnés
    expect(retentionOf(hist('a', [[-40, 'good'], [-37, 'good'], [-30, 'good']]))).toEqual({ ...none, worked14: true, held14: true }); // 3 → 7 → 14
    expect(retentionOf(hist('a', [[-80, 'good'], [-45, 'good']]))).toEqual({ worked14: true, held14: true, worked30: true, held30: true }); // P4 : 35 jours tenus
    expect(retentionOf(hist('a', [[-80, 'good'], [-45, 'good'], [-2, 'again']]))).toMatchObject({ worked30: true, held30: false });
    expect(retentionOf(hist('a', [[-80, 'good'], [-45, 'again']]))).toMatchObject({ worked30: true, held30: false }); // testée à 35 jours, ratée
  });
  it('saut d’accélération non vérifié : ne compte pas ; vérifié à son échéance : compte', () => {
    const jumped = hist('a', [[-10, 'good'], [-7, 'good', { accel: 30 }]]);
    expect(retentionOf(jumped)).toMatchObject({ worked14: false, worked30: false });
    expect(retentionOf([...jumped, ...hist('a', [[23, 'good']])])).toMatchObject({ worked30: true, held30: true });
    expect(retentionOf([...jumped, ...hist('a', [[23, 'again']])])).toMatchObject({ worked30: true, held30: false });
  });
  it('reprises et tests libres sans effet hors du rejeu ; un QCM juste de test libre n’est pas un test, un échec en est un', () => {
    expect(retentionOf(hist('a', [[-60, 'good'], [-45, 'good', { mode: 'libre', correct: true, noEffect: true }]])).worked14).toBe(false);
    expect(retentionOf(hist('a', [[-60, 'good'], [-45, 'again', { mode: 'libre', correct: false }]]))).toMatchObject({ worked14: true, held14: false });
    expect(retentionOf(hist('a', [[-60, 'good'], [-59, 'good', { repeat: true }]])).worked14).toBe(false);
  });
});

describe('maîtrise d’une notion (seuils validés le 7 décembre, appliqués aux cartes qui ont atteint le palier)', () => {
  const held30 = (id: string) => ({ cardId: id, entries: hist(id, [[-80, 'good'], [-45, 'good']]) });
  const failed30 = (id: string) => ({ cardId: id, entries: hist(id, [[-80, 'good'], [-45, 'again']]) });
  const intro = (id: string) => ({ cardId: id, entries: hist(id, [[-3, 'good']]) }); // palier pas encore atteint
  const accelerated = (id: string) => ({ cardId: id, entries: hist(id, [[-10, 'good'], [-7, 'good', { accel: 30 }]]) });

  it('intervalle attribué ≠ preuve : des cartes accélérées non encore retrouvées ne comptent pas', () => {
    const cards = ['a', 'b', 'c', 'd', 'e'].map(accelerated);
    expect(notionEvidence(cards)).toMatchObject({ worked14: 0, worked30: 0 });
    expect(notionLevel(notionEvidence(cards))).toBe('none');
  });
  it('au rythme normal, pas d’attente supplémentaire : 3 réussites (3, 7 puis 14 jours gagnés) suffisent au palier de 14 jours', () => {
    const normal = (id: string) => ({ cardId: id, entries: hist(id, [[-12, 'good'], [-9, 'good'], [-2, 'good']]) });
    expect(notionLevel(notionEvidence(['a', 'b', 'c'].map(normal)))).toBe('good');
  });
  it('bien maîtrisée : ≥ 3 cartes au palier de 14 jours, ≥ 70 % le tiennent, ≤ 2 erreurs récentes', () => {
    const cards = [held30('a'), held30('b'), held30('c'), failed30('d')];
    expect(notionLevel(notionEvidence(cards))).toBe('good'); // 3/4 = 75 %, 1 erreur
    expect(notionLevel(notionEvidence([held30('a'), held30('b'), failed30('c'), failed30('d')]))).toBe('none'); // 50 %
  });
  it('parfaitement maîtrisée : ≥ 5 cartes au palier de 30 jours, ≥ 90 % le tiennent, ≤ 1 erreur', () => {
    const five = ['a', 'b', 'c', 'd', 'e'].map(held30);
    expect(notionLevel(notionEvidence(five))).toBe('perfect');
    expect(notionLevel(notionEvidence([...five, failed30('f')]))).toBe('good'); // 5/6 < 90 %
  });
  it('un nouveau lot de cartes ne dilue pas la maîtrise (cartes sans palier hors dénominateur)', () => {
    const five = ['a', 'b', 'c', 'd', 'e'].map(held30);
    const many = Array.from({ length: 40 }, (_, i) => intro(`n${i}`));
    expect(notionLevel(notionEvidence([...five, ...many]))).toBe('perfect');
  });
  it('erreurs récentes : une réponse de test libre par carte et par jour, QCM juste compté moitié', () => {
    const five = ['a', 'b', 'c', 'd', 'e'].map(held30);
    const same = { cardId: 'x', entries: [0, 1, 2].map((i) => ({ ...hist('x', [[0, 'again', { mode: 'libre' as const, noEffect: true as const }]])[0]!, at: `${D}T1${i}:00:00.000Z` })) };
    expect(notionEvidence([...five, same]).errors).toBe(1);
    const mcq = { cardId: 'm', entries: Array.from({ length: 20 }, (_, i) => ({ ...hist('m', [[-1, 'good', { mode: 'libre' as const, correct: true }]])[0]!, cardId: `m${i}` })) };
    const oldError = { cardId: 'o', entries: hist('o', [[-5, 'again']]) };
    // 20 QCM justes (poids 0,5) remplissent la fenêtre de 10 : l'erreur plus ancienne en sort
    expect(notionEvidence([mcq, oldError]).errors).toBe(0);
  });
});

describe('point de décision et saut (corrections I2 et I3)', () => {
  it('première série de deux bonnes réponses, à des jours différents, même après un échec initial', () => {
    expect(isFirstSeries(hist('c', [[-3, 'good']]), 'good', D)).toBe(true);
    expect(isFirstSeries(hist('c', [[-3, 'good']]), 'hard', D)).toBe(false);
    expect(isFirstSeries(hist('c', [[-4, 'again'], [-3, 'good']]), 'good', D)).toBe(true); // I2
    expect(isFirstSeries(hist('c', [[-9, 'again'], [-8, 'again'], [-5, 'hard'], [-3, 'good']]), 'easy', D)).toBe(true);
    expect(isFirstSeries(hist('c', [[0, 'good']]), 'good', D)).toBe(false); // même jour
    expect(isFirstSeries(hist('c', [[-3, 'good', { repeat: true }]]), 'good', D)).toBe(false); // reprise : pas une réponse du premier passage
  });
  it('une seule décision par carte : série déjà passée, ou carte déjà accélérée puis ratée', () => {
    expect(isFirstSeries(hist('c', [[-10, 'good'], [-7, 'good']]), 'good', D)).toBe(false);
    expect(isFirstSeries(hist('c', [[-40, 'good'], [-37, 'good', { accel: 30 }], [-7, 'again'], [-6, 'good']]), 'good', D)).toBe(false);
    expect(isFirstSeries(hist('c', [[-10, 'good'], [-7, 'again', { accel: 0 }], [-3, 'good']]), 'good', D)).toBe(false);
  });
  it('tests libres sans effet sur l’état : ignorés pour la série', () => {
    expect(isFirstSeries(hist('c', [[-5, 'good'], [-4, 'good', { mode: 'libre', noEffect: true }]]), 'good', D)).toBe(true);
    expect(isFirstSeries(hist('c', [[-5, 'good'], [-4, 'again', { mode: 'libre' }]]), 'good', D)).toBe(false);
  });
  it('saut à 14 ou 30 jours, jamais plus court que le rythme normal ; graine de test libre = deuxième bonne réponse', () => {
    const first = applyRating(undefined, 'c', 'good', addDays(D, -3), NOW);
    const normal = applyRating(first, 'c', 'good', D, NOW);
    expect(normal.intervalDays).toBe(7);
    expect(applyDecision(normal, 'good', 14, D)).toMatchObject({ intervalDays: 14, successStreak: 3, accel: 14, dueDay: addDays(D, 14) });
    expect(applyDecision(normal, 'good', 30, D)).toMatchObject({ intervalDays: 30, successStreak: 4, accel: 30 });
    expect(applyDecision(normal, 'good', 0, D)).toMatchObject({ intervalDays: 7, accel: 0 });
    const easy = applyRating(first, 'c', 'easy', D, NOW); // rythme normal « Facile » : 14 jours
    expect(applyDecision(easy, 'easy', 14, D)).toMatchObject({ intervalDays: 14, accel: 0 });
    // I3 : jamais révisée, juste en test libre un jour précédent, puis « Correct » : 7 jours au rythme normal
    const seeded = asSecondSuccess(applyRevision(undefined, 'c', 'good', D, NOW), 'good', D);
    expect(seeded).toMatchObject({ intervalDays: 7, successStreak: 2, reviewCount: 1, dueDay: addDays(D, 7) });
  });
});

describe('contrôle automatique, échantillons propres à chaque rythme (correction I1)', () => {
  const add = (sm: AccelSamples, level: 0 | 14 | 30, n: number, failed: number, day = D) => {
    for (let i = 0; i < n; i++) sm = pushOutcome(sm, { day, level, failed: i < failed });
    return sm;
  };
  it('peu de données : paliers permis', () => {
    expect(levelAllowed(emptySamples(), 30, D)).toBe(true);
    expect(levelAllowed(add(emptySamples(), 30, 29, 29), 30, D)).toBe(true);
  });
  it('palier deux fois plus en échec que le rythme normal : suspendu ; seuils inchangés', () => {
    const base = add(emptySamples(), 0, 50, 5); // 10 %
    expect(levelAllowed(add(base, 30, 30, 6), 30, D)).toBe(true); // 20 % = 2 × 10 % : toléré
    expect(levelAllowed(add(base, 30, 30, 7), 30, D)).toBe(false);
  });
  it('les échantillons ne s’évincent pas entre rythmes', () => {
    let sm = add(add(emptySamples(), 0, 50, 5), 30, 30, 15); // palier 30 en échec
    sm = add(sm, 0, 1000, 100); // beaucoup de cartes au rythme normal ensuite
    expect(sm.d30).toHaveLength(30);
    expect(sm.normal).toHaveLength(ACCEL_CONTROL.keepPerLevel);
    expect(levelAllowed(sm, 30, D)).toBe(false); // la suspension tient
  });
  it('suspension : 30 → 14 → normal ; une carte sur quatre reste essayée au palier suspendu', () => {
    const sm = add(add(add(emptySamples(), 0, 50, 5), 30, 30, 15), 14, 30, 15);
    const ids = Array.from({ length: 400 }, (_, i) => `carte-${i}`);
    const targets = ids.map((id) => chooseTarget('perfect', sm, id, D));
    const probes30 = targets.filter((t) => t === 30).length;
    expect(probes30 / ids.length).toBeGreaterThan(0.18);
    expect(probes30 / ids.length).toBeLessThan(0.32);
    expect(targets.every((t, i) => t === (isProbe(ids[i]!, 30) ? 30 : isProbe(ids[i]!, 14) ? 14 : 0))).toBe(true);
    expect(chooseTarget('none', sm, 'x', D)).toBe(0);
  });
  it('réactivation : les 30 derniers essais redeviennent bons', () => {
    let sm = add(add(emptySamples(), 0, 50, 5), 30, 30, 15);
    expect(levelAllowed(sm, 30, D)).toBe(false);
    sm = add(sm, 30, 25, 0, addDays(D, 1));
    expect(levelAllowed(sm, 30, addDays(D, 1))).toBe(true); // aucun échec parmi les 30 derniers essais
  });
  it('fenêtre de 120 jours ; ancien format (liste unique) relu', () => {
    const old = addDays(D, -(ACCEL_CONTROL.windowDays + 1));
    expect(levelAllowed(add(add(emptySamples(), 0, 50, 5, old), 30, 30, 20, old), 30, D)).toBe(true);
    const legacy = parseSamples([{ day: D, level: 30, failed: true }, { day: D, level: 0, failed: false }, { bad: 1 }]);
    expect(legacy).toEqual({ normal: [{ day: D, failed: false }], d14: [], d30: [{ day: D, failed: true }] });
  });
  it('résultat conservé à l’évaluation qui efface la marque, test libre compris', () => {
    const marked = { ...st('c', D), accel: 14 as const };
    const after = applyRevision(marked, 'c', 'again', D, NOW);
    expect(outcomeOf(marked, after, 'again', D)).toEqual({ day: D, level: 14, failed: true });
    const early = applyRevision({ ...marked, dueDay: addDays(D, 10), intervalDays: 14 }, 'c', 'good', D, NOW);
    expect(early.accel).toBe(14); // révision anticipée réussie : la marque attend la vraie échéance
    expect(outcomeOf({ ...marked, dueDay: addDays(D, 10) }, early, 'good', D)).toBeNull();
  });
});

// ---------- Stockage ----------

let n = 0;
const M = { externalId: 0, matiere: 1, theme: 2, notion: 3, question: 4, reponse: 5 } as const;
async function library(rows: string[][], name = `lotA-${++n}`) {
  const db = await openFlashcardsDb(name);
  await repo.commitImport(db, { kind: 'new', name: 'Lib' }, 'lib.csv', buildCards(rows, M, {}).drafts, NOW);
  const cards = await repo.getCardsOfCollection(db, (await repo.listCollections(db))[0]!.collectionId);
  const id = (ext: string) => cards.find((c) => c.externalId === ext)!.cardId;
  return { db, id, name };
}
/** Révision d'une liste de cartes, une note par carte, un jour donné */
async function revise(db: DB, ids: string[], ratings: ('again' | 'hard' | 'good' | 'easy')[], today: string) {
  const s0 = createSession({ kind: 'node', nodeId: ROOT_ID }, 'R', { count: null, format: 'all', order: 'library' }, ids, `${today}T09:00:00.000Z`, 'revision');
  await repo.startNewSession(db, s0, `${today}T09:00:00.000Z`);
  const ctl = new SessionController(s0, (x) => repo.saveRevisionTransition(db, x, today, `${today}T10:00:00.000Z`));
  let s = s0;
  for (let i = 0; i < ids.length; i++) s = ((await ctl.apply(advance(recordAnswer(s, ids[i]!, selfEvaluate(ratings[i]!, NOW)), NOW))) as { session: TestSession }).session;
  while (s.status === 'in_progress') s = ((await ctl.apply(advance(recordAnswer(s, s.repeatIds![s.currentIndex - s.cardIds.length]!, selfEvaluate('good', NOW)), NOW))) as { session: TestSession }).session;
}

describe('séance réglée sur le temps (stockage)', () => {
  it('lancement : file = temps restant, minutes libres et cartes protégées enregistrées ; plusieurs séances dans la journée', async () => {
    const rows = Array.from({ length: 30 }, (_, i) => [`C${i}`, 'Calcul', 'T', `N${i % 6}`, `Q${i}`, 'R']);
    const { db } = await library(rows);
    await studyAll(db);
    await repo.setDailyMinutes(db, 10);
    const metas = await repo.loadAllMeta(db);
    const p = await previewPlan(db, metas, D);
    expect(p.queue).toHaveLength(10);
    const res = await startReviewAllStudied(db, { nodeId: ROOT_ID, scopeLabel: 'Tout', expectedQueue: p.queue, confirmedReplace: [], today: D, now: NOW });
    if (res.status !== 'started') throw new Error(res.status);
    expect(res.session.fit).toEqual({ protect: p.protect });
    // 4 cartes faites, dont une ratée (et reprise) : 5 minutes utilisées, 5 restantes
    await revise(db, p.queue.slice(0, 4), ['good', 'again', 'good', 'good'], D);
    const p2 = await previewPlan(db, metas, D);
    expect(p2.queue).toHaveLength(5);
  });

  it('temps non choisi : aucun lancement possible', async () => {
    const { db } = await library([['C1', 'Calcul', 'T', 'N', 'Q', 'R']]);
    await studyAll(db);
    await expect(repo.startReviewSession(db, { nodeId: ROOT_ID, scopeLabel: 'x', expectedQueue: [], confirmedReplace: [], today: D })).rejects.toThrow(/temps de révision/);
  });
});

/** Historique écrit directement (évaluations passées, décalages en jours par rapport à D) */
async function seedLog(db: DB, cardId: string, unit: string | undefined, items: [number, 'again' | 'hard' | 'good' | 'easy'][]) {
  for (const [off, rating] of items) {
    await db.put('reviewLog', {
      logId: `seed-${cardId}-${off}`,
      cardId,
      sessionId: 'seed',
      at: `${addDays(D, off)}T09:00:00.000Z`,
      day: addDays(D, off),
      rating,
      repeat: false,
      intervalDays: 30,
      dueDay: addDays(D, off + 30),
      ...(unit !== undefined ? { unit } : {}),
    });
  }
}

describe('historique par notion et accélération (stockage)', () => {
  /** Notion N1 : 6 cartes retrouvées et réussies après plus de 30 jours, et 2 nouvelles cartes */
  async function masteredNotion() {
    const rows = [...Array.from({ length: 6 }, (_, i) => [`O${i}`, 'Droit', 'T', 'N1', `Ancienne ${i}`, 'R']), ['X1', 'Droit', 'T', 'N1', 'Nouvelle 1', 'R'], ['X2', 'Droit', 'T', 'N1', 'Nouvelle 2', 'R']];
    const lib = await library(rows);
    const unit = (await repo.getCard(lib.db, lib.id('O0')))!.pathKey;
    for (let i = 0; i < 6; i++) {
      await lib.db.put('reviewStates', { ...st(lib.id(`O${i}`), addDays(D, 20), { intervalDays: 30, successStreak: 4 }) });
      await seedLog(lib.db, lib.id(`O${i}`), unit, [[-80, 'good'], [-45, 'good']]);
    }
    return { ...lib, unit };
  }

  it('chaque ligne d’historique porte la notion de la carte', async () => {
    const { db, id } = await masteredNotion();
    await revise(db, [id('X1')], ['good'], addDays(D, -3));
    const [line] = await repo.getReviewLogForCard(db, id('X1'));
    expect(line!.unit).toBe((await repo.getCard(db, id('X1')))!.pathKey);
  });

  it('notion parfaitement maîtrisée : deuxième bonne réponse → 30 jours, décision et résultat conservés', async () => {
    const { db, id } = await masteredNotion();
    await revise(db, [id('X1')], ['good'], addDays(D, -3));
    await revise(db, [id('X1')], ['good'], D);
    expect(await repo.getReviewState(db, id('X1'))).toMatchObject({ intervalDays: 30, accel: 30, dueDay: addDays(D, 30) });
    expect((await repo.getReviewLogForCard(db, id('X1'))).at(-1)).toMatchObject({ accel: 30 });
    // Révision suivante (ratée) : la marque est effacée et le résultat alimente l'échantillon du palier 30
    await revise(db, [id('X1')], ['again'], addDays(D, 30));
    expect((await repo.getReviewState(db, id('X1')))!.accel).toBeUndefined();
    expect(await repo.getSetting(db, ACCEL_OUTCOMES_KEY, null)).toEqual({ normal: [], d14: [], d30: [{ day: addDays(D, 30), failed: true }] });
  });

  it('notion sans données : rythme normal (marque 0)', async () => {
    const { db, id } = await library([['X1', 'Droit', 'T', 'N9', 'Q', 'R']]);
    await revise(db, [id('X1')], ['good'], addDays(D, -3));
    await revise(db, [id('X1')], ['good'], D);
    expect(await repo.getReviewState(db, id('X1'))).toMatchObject({ intervalDays: 7, accel: 0 });
  });

  it('cartes sans libellé de notion : jamais accélérées', async () => {
    const rows = [...Array.from({ length: 6 }, (_, i) => [`O${i}`, 'Droit', 'T', '', `Ancienne ${i}`, 'R']), ['X1', 'Droit', 'T', '', 'Nouvelle', 'R']];
    const { db, id } = await library(rows);
    for (let i = 0; i < 6; i++) await seedLog(db, id(`O${i}`), undefined, [[-80, 'good'], [-45, 'good']]);
    await revise(db, [id('X1')], ['good'], addDays(D, -3));
    await revise(db, [id('X1')], ['good'], D);
    expect(await repo.getReviewState(db, id('X1'))).toMatchObject({ intervalDays: 7, accel: 0 });
  });

  it('maîtrise conservée après suppression des anciennes cartes (nouveau lot sur la même notion)', async () => {
    const { db, id } = await masteredNotion();
    for (let i = 0; i < 6; i++) await repo.deleteCard(db, id(`O${i}`));
    await revise(db, [id('X2')], ['good'], addDays(D, -3));
    await revise(db, [id('X2')], ['good'], D);
    expect(await repo.getReviewState(db, id('X2'))).toMatchObject({ intervalDays: 30, accel: 30 });
  });
});

describe('migration v4 et restauration d’une ancienne sauvegarde', () => {
  it('v3 → v4 : index ajoutés, historique rattaché à sa notion quand la carte la quitte (sauf cartes déjà supprimées)', async () => {
    const name = `lotA-mig-${++n}`;
    // Notion actuelle de la carte, calculée par l'application
    const { db, id } = await library([['A', 'Droit', 'T', 'N1', 'Q', 'R']]);
    const pathKey = (await repo.getCard(db, id('A')))!.pathKey;
    db.close();
    // Base « v3 » : historique sans notion, une ligne d'une carte supprimée
    const v3 = await openDB(name, 3, {
      upgrade(d) {
        const c = d.createObjectStore('cards', { keyPath: 'cardId' });
        c.createIndex('byCollection', 'collectionId');
        c.createIndex('byCollectionExternal', ['collectionId', 'externalId'], { unique: true });
        c.createIndex('byMatiere', 'matiere');
        c.createIndex('byPath', 'pathKey');
        d.createObjectStore('collections', { keyPath: 'collectionId' });
        d.createObjectStore('sessions', { keyPath: 'sessionId' }).createIndex('byStatus', 'status');
        d.createObjectStore('settings', { keyPath: 'key' });
        d.createObjectStore('reviewStates', { keyPath: 'cardId' }).createIndex('byDue', 'dueDay');
        const l = d.createObjectStore('reviewLog', { keyPath: 'logId' });
        l.createIndex('byCard', 'cardId');
        l.createIndex('bySession', 'sessionId');
        l.createIndex('byDay', 'day');
      },
    });
    await v3.put('cards', { cardId: id('A'), collectionId: 'col', matiere: 'Droit', theme: 'T', notion: 'N1', pathKey, question: 'Q', rawQuestion: 'Q', reponse: 'R', formatQuestion: 'open', sourceRow: 1, sourceFile: 'f', contentHash: 'h', createdAt: NOW, updatedAt: NOW });
    await v3.put('reviewStates', st(id('A'), addDays(D, 3), { intervalDays: 3 }));
    await v3.put('reviewLog', { logId: 'l1', cardId: id('A'), sessionId: 's', at: NOW, day: D, rating: 'good', repeat: false, intervalDays: 3, dueDay: addDays(D, 3) });
    await v3.put('reviewLog', { logId: 'l2', cardId: 'supprimee', sessionId: 's', at: NOW, day: D, rating: 'good', repeat: false, intervalDays: 3, dueDay: addDays(D, 3) });
    // Carte dont la progression a été réinitialisée en 1.2 (modification importante) : historique, pas d'état
    await v3.put('cards', { cardId: 'remplacee', collectionId: 'col', matiere: 'Droit', theme: 'T', notion: 'N1', pathKey, question: 'Q2', rawQuestion: 'Q2', reponse: 'R', formatQuestion: 'open', sourceRow: 2, sourceFile: 'f', contentHash: 'h2', createdAt: NOW, updatedAt: NOW });
    await v3.put('reviewLog', { logId: 'l3', cardId: 'remplacee', sessionId: 's', at: NOW, day: D, rating: 'good', repeat: false, intervalDays: 3, dueDay: addDays(D, 3) });
    v3.close();
    const migrated = await openFlashcardsDb(name);
    expect(migrated.version).toBe(5);
    // Historique non réécrit par la migration (performances) : notion rattachée quand la carte quitte sa notion
    expect((await migrated.get('reviewLog', 'l1'))!.unit).toBeUndefined();
    expect((await migrated.get('reviewLog', 'l2'))!.unit).toBeUndefined();
    // I4 : ancienne question inconnue, ni preuve pour la carte (historyFrom), ni preuve pour une notion (pas de notion)
    const replaced = (await migrated.get('cards', 'remplacee'))!;
    expect(replaced.historyFrom! > NOW).toBe(true); // postérieur à toutes ses évaluations, même datées après l'horloge
    expect(replaced).toMatchObject({ question: 'Q2', contentHash: 'h2', updatedAt: NOW }); // contenu et dates inchangés
    expect((await migrated.get('reviewLog', 'l3'))!.unit).toBeUndefined();
    expect((await migrated.get('cards', id('A')))!.historyFrom).toBeUndefined();
    // Suppression : l'évaluation de la 1.2 reste une preuve pour la notion de la carte ; celle de l'ancienne question
    // de la carte réinitialisée en 1.2 reste sans notion
    await repo.deleteCard(migrated, id('A'));
    await repo.deleteCard(migrated, 'remplacee');
    expect((await migrated.get('reviewLog', 'l1'))!.unit).toBe(pathKey);
    expect((await migrated.get('reviewLog', 'l3'))!.unit).toBeUndefined();
    expect(await migrated.countFromIndex('reviewLog', 'byUnit', pathKey)).toBe(1);
  });

  it('restauration d’une sauvegarde sans notion dans l’historique : rattachement à la restauration', async () => {
    const { db, id } = await library([['A', 'Droit', 'T', 'N1', 'Q', 'R']]);
    await revise(db, [id('A')], ['good'], D);
    const backup = await buildBackup(db, NOW);
    const old = { ...backup, reviewLog: backup.reviewLog.map(({ unit: _u, ...rest }) => rest) };
    const parsed = parseBackup(JSON.stringify({ ...old, checksum: backupChecksum(old) }));
    if (!parsed.ok) throw new Error(parsed.errors.join(' '));
    const fresh = await openFlashcardsDb(`lotA-restore-${++n}`);
    await restoreBackup(fresh, parsed.data);
    const [line] = await repo.getReviewLogForCard(fresh, id('A'));
    expect(line!.unit).toBe((await repo.getCard(fresh, id('A')))!.pathKey);
    // Le temps de révision d'une sauvegarde antérieure n'existe pas : la question sera posée
    expect(await repo.getDailyMinutes(fresh)).toBe(null);
  });
});
