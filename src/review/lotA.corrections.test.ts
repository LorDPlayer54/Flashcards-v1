// v1.3 (lot A corrigé, décembre 2026) : tests de non-régression des six problèmes de l'audit révisé du lot A.
// Chaque bloc reproduit le cas signalé par le chemin de production (stockage IndexedDB, transitions enregistrées).
//  B1 temps du jour garanti à chaque évaluation ; B2 preuves de rétention mesurées ; I1 échantillons par rythme ;
//  I2 première série de deux bonnes réponses ; I3 première bonne réponse en test libre ; I4 cartes supprimées,
//  reclassées, remplacées.
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import type { CardMeta, TestSession } from '../domain/types';
import { buildCards } from '../imports/buildCards';
import { openFlashcardsDb, type DB } from '../storage/db';
import * as repo from '../storage/repo';
import { buildBackup } from '../backup/export';
import { backupChecksum, parseBackup } from '../backup/archive';
import { restoreBackup } from '../backup/restore';
import { ROOT_ID } from '../taxonomy/tree';
import { advance, createSession, recordAnswer, selfEvaluate, summarize } from '../tests/session';
import { SessionController, type ApplyOutcome } from '../tests/sessionController';
import { previewPlan } from '../tests/dayPlan';
import { studyAll } from '../tests/studyAll';
import { ACCEL_OUTCOMES_KEY, emptySamples, isProbe, notionEvidence, notionLevel, pushOutcome, retentionOf, type AccelSamples, type HistoryEntry } from './acceleration';
import { MIN_NEW_PER_DAY, passagesFromLog, planDay } from './queue';
import { activity, collectAnswers, sessionHistory } from '../statistics/stats';
import { addDays, type Rating, type ReviewState } from './schedule';

const D = '2026-12-10';
const at = (day: string, hh = '10') => `${day}T${hh}:00:00.000Z`;
const CFG = { count: null, format: 'all', order: 'library' } as const;

let n = 0;
const M = { externalId: 0, matiere: 1, theme: 2, notion: 3, question: 4, reponse: 5 } as const;
async function library(rows: string[][]) {
  const db = await openFlashcardsDb(`lotA-corr-${++n}`);
  await repo.commitImport(db, { kind: 'new', name: 'Lib' }, 'lib.csv', buildCards(rows, M, {}).drafts, at(addDays(D, -200)));
  const collectionId = (await repo.listCollections(db))[0]!.collectionId;
  const cards = await repo.getCardsOfCollection(db, collectionId);
  const id = (ext: string) => cards.find((c) => c.externalId === ext)!.cardId;
  return { db, id, collectionId };
}
const rowsOf = (prefix: string, count: number, notion: string, matiere = 'Droit') =>
  Array.from({ length: count }, (_, i) => [`${prefix}${i}`, matiere, 'T', notion, `${prefix} question ${i}`, 'R']);

/** Historique écrit directement : [décalage en jours par rapport à D, note] */
async function seedLog(db: DB, cardId: string, unit: string | undefined, items: [number, Rating][], extra: Record<string, unknown> = {}) {
  for (const [off, rating] of items) {
    await db.put('reviewLog', {
      logId: `seed-${cardId}-${off}`,
      cardId,
      sessionId: 'seed',
      at: at(addDays(D, off), '09'),
      day: addDays(D, off),
      rating,
      repeat: false,
      intervalDays: 30,
      dueDay: addDays(D, off + 30),
      ...(unit !== undefined ? { unit } : {}),
      ...extra,
    });
  }
}
const state = (cardId: string, dueDay: string, extra: Partial<ReviewState> = {}): ReviewState => ({
  cardId,
  status: 'review',
  reviewCount: 2,
  lapses: 0,
  successStreak: 3,
  lastRating: 'good',
  intervalDays: 14,
  firstReviewedDay: addDays(D, -60),
  lastReviewedAt: at(addDays(dueDay, -14)),
  lastReviewedDay: addDays(dueDay, -14),
  dueDay,
  ...extra,
});

/** Cartes retrouvées et réussies après 35 jours (palier de 30 jours gagné et tenu) */
async function proveNotion(db: DB, ids: string[], unit: string) {
  for (const id of ids) {
    await db.put('reviewStates', state(id, addDays(D, 40), { intervalDays: 60 }));
    await seedLog(db, id, unit, [[-80, 'good'], [-45, 'good']]);
  }
}

/** Révision d'une liste de cartes, une note par carte (reprises réussies), un jour donné ; temps du jour non réglé */
async function revise(db: DB, ids: string[], ratings: Rating[], today: string) {
  const s0 = createSession({ kind: 'node', nodeId: ROOT_ID }, 'R', CFG, ids, at(today, '09'), 'revision');
  await repo.startNewSession(db, s0, at(today, '09'));
  const ctl = new SessionController(s0, (x) => repo.saveRevisionTransition(db, x, today, at(today)));
  let s = s0;
  const step = async (next: TestSession) => (s = ((await ctl.apply(next)) as { session: TestSession }).session);
  for (let i = 0; i < ids.length; i++) await step(advance(recordAnswer(s, ids[i]!, selfEvaluate(ratings[i]!, at(today))), at(today)));
  while (s.status === 'in_progress') await step(advance(recordAnswer(s, s.repeatIds![s.currentIndex - s.cardIds.length]!, selfEvaluate('good', at(today))), at(today)));
}

/** Réponse de test libre (question ouverte), un jour donné */
async function freeTest(db: DB, cardId: string, rating: Rating, day: string) {
  const t = createSession({ kind: 'node', nodeId: ROOT_ID }, 'Test', CFG, [cardId], at(day, '08'), 'libre');
  await repo.startNewSession(db, t, at(day, '08'));
  await repo.saveEvaluatedTransition(db, { ...advance(recordAnswer(t, cardId, selfEvaluate(rating, at(day, '08'))), at(day, '08')), revision: 1 }, day, at(day, '08'));
}

const usedOn = async (db: DB, day: string) => passagesFromLog(await db.getAllFromIndex('reviewLog', 'byDay', day), day);

// ---------- B1 ----------

describe('B1 : le temps du jour est garanti à chaque évaluation', () => {
  /** Séance de révision enregistrée telle quelle (séance de la 1.2.0 : sans réglage `fit`) */
  async function storedSession(db: DB, ids: string[], createdDay: string, fit?: TestSession['fit']) {
    const s = { ...createSession({ kind: 'node', nodeId: ROOT_ID }, 'R', CFG, ids, at(createdDay, '09'), 'revision'), ...(fit ? { fit } : {}) };
    await repo.startNewSession(db, s, at(createdDay, '09'));
    return s;
  }
  /** Contrôleur de la séance reprise (comme l'écran : ajustement au chargement, puis à chaque enregistrement) */
  async function resume(db: DB, sessionId: string, today: string) {
    const s = (await repo.refitRevisionSession(db, sessionId, today, at(today)))!;
    return { s, ctl: new SessionController(s, (x) => repo.saveRevisionTransition(db, x, today, at(today))) };
  }
  const answer = async (ctl: SessionController, s: TestSession, rating: Rating, today: string) => {
    const id = s.currentIndex < s.cardIds.length ? s.cardIds[s.currentIndex]! : s.repeatIds![s.currentIndex - s.cardIds.length]!;
    const out: ApplyOutcome = await ctl.apply(advance(recordAnswer(s, id, selfEvaluate(rating, at(today))), at(today)));
    if (out.status !== 'saved') throw new Error(out.status);
    return out.session;
  };
  const pending = (s: TestSession) => s.cardIds.length + (s.repeatIds?.length ?? 0) - s.currentIndex;

  it('séance de la 1.2.0 reprise : raccourcie au temps restant, réponses déjà données conservées', async () => {
    const { db, id } = await library(rowsOf('C', 30, 'N1'));
    await studyAll(db);
    await repo.setDailyMinutes(db, 10);
    await seedLog(db, id('C29'), undefined, [[0, 'good']]); // un passage déjà fait aujourd'hui, ailleurs
    const ids = Array.from({ length: 20 }, (_, i) => id(`C${i}`));
    const s0 = await storedSession(db, ids, D);
    const { s, ctl } = await resume(db, s0.sessionId, D);
    expect(pending(s)).toBe(9);
    let cur = s;
    while (cur.status === 'in_progress') cur = await answer(ctl, cur, 'good', D);
    expect(await usedOn(db, D)).toBe(10);
    expect(summarize(cur)).toMatchObject({ total: 9, answered: 9, notAnswered: 0 });
  });

  it('reprises comprises : chaque « À revoir » retire une carte non vue, le total du jour reste exact', async () => {
    const { db, id } = await library(rowsOf('C', 30, 'N1'));
    await studyAll(db);
    await repo.setDailyMinutes(db, 8);
    const s0 = await storedSession(db, Array.from({ length: 8 }, (_, i) => id(`C${i}`)), D, {});
    let { s, ctl } = await resume(db, s0.sessionId, D);
    const ratings: Rating[] = ['again', 'good', 'again', 'good', 'good', 'good', 'good', 'good', 'good', 'good'];
    let i = 0;
    while (s.status === 'in_progress') s = await answer(ctl, s, ratings[i++] ?? 'good', D);
    expect(await usedOn(db, D)).toBe(8);
    expect(summarize(s)).toMatchObject({ total: 6, answered: 6, repeats: { planned: 2, done: 2 } });
    // Rien n'est proposé de plus aujourd'hui, et aucune carte réussie aujourd'hui n'est reproposée
    expect((await previewPlan(db, await repo.loadAllMeta(db), D)).queue).toEqual([]);
    await repo.setDailyMinutes(db, 20);
    const more = await previewPlan(db, await repo.loadAllMeta(db), D);
    expect(more.queue).toHaveLength(12);
    const reviewedToday = new Set((await db.getAllFromIndex('reviewLog', 'byDay', D)).map((e) => e.cardId));
    expect(more.queue.filter((c) => reviewedToday.has(c))).toEqual([]);
  });

  it('séance commencée avant minuit : le temps du nouveau jour s’applique (ni moins ni plus)', async () => {
    const { db, id } = await library(rowsOf('C', 30, 'N1'));
    await studyAll(db);
    await repo.setDailyMinutes(db, 10);
    const veille = addDays(D, -1);
    await seedLog(db, id('C29'), undefined, Array.from({ length: 1 }, () => [-1, 'good'] as [number, Rating]));
    // La veille : 9 passages déjà faits, séance d'une carte lancée à 23 h 58 avec 0 minute libre (lot A : slack 0)
    const s0 = await storedSession(db, [id('C0'), id('C1'), id('C2'), id('C3')], veille, { slack: 0 });
    // Après minuit : la carte est ratée ; le nouveau jour a 10 minutes, la reprise est gardée et rien n'est retiré
    const { s, ctl } = await resume(db, s0.sessionId, D);
    const s1 = await answer(ctl, s, 'again', D);
    expect(s1.cardIds).toHaveLength(4);
    expect(s1.repeatIds).toHaveLength(1);
    let cur = s1;
    while (cur.status === 'in_progress') cur = await answer(ctl, cur, 'good', D);
    expect(await usedOn(db, D)).toBe(5);
    expect((await previewPlan(db, await repo.loadAllMeta(db), D)).queue).toHaveLength(5);
  });

  it('temps modifié pendant la séance : la suite s’ajuste ; sous le temps déjà utilisé, la révision du jour prend fin', async () => {
    const { db, id } = await library(rowsOf('C', 30, 'N1'));
    await studyAll(db);
    await repo.setDailyMinutes(db, 12);
    const s0 = await storedSession(db, Array.from({ length: 12 }, (_, i) => id(`C${i}`)), D, {});
    let { s, ctl } = await resume(db, s0.sessionId, D);
    for (let i = 0; i < 5; i++) s = await answer(ctl, s, 'good', D);
    await repo.setDailyMinutes(db, 8);
    s = await answer(ctl, s, 'good', D); // 6 passages faits, 2 restent
    expect(pending(s)).toBe(2);
    s = await answer(ctl, s, 'good', D);
    await repo.setDailyMinutes(db, 5); // moins que le temps déjà utilisé (7)
    const end = (await repo.refitRevisionSession(db, s.sessionId, D, at(D)))!;
    expect(end.status).toBe('finished');
    expect(Object.keys(end.answers)).toHaveLength(7);
    expect(summarize(end)).toMatchObject({ total: 7, answered: 7, notAnswered: 0 });
    expect(await usedOn(db, D)).toBe(7);
  });

  it('séance interrompue puis reprise plus tard (temps réduit entre-temps) : reprise ajustée, réponses conservées', async () => {
    const { db, id } = await library(rowsOf('C', 30, 'N1'));
    await studyAll(db);
    await repo.setDailyMinutes(db, 12);
    const s0 = await storedSession(db, Array.from({ length: 12 }, (_, i) => id(`C${i}`)), D, {});
    let { s, ctl } = await resume(db, s0.sessionId, D);
    s = await answer(ctl, s, 'again', D);
    s = await answer(ctl, s, 'good', D);
    // Interruption ; le lendemain, 5 minutes
    await repo.setDailyMinutes(db, 5);
    const next = addDays(D, 1);
    const r = await resume(db, s.sessionId, next);
    expect(r.s.answers).toEqual(s.answers);
    expect(pending(r.s)).toBe(5); // 4 cartes non vues et la reprise en attente
    let cur = r.s;
    while (cur.status === 'in_progress') cur = await answer(r.ctl, cur, 'good', next);
    expect(await usedOn(db, D)).toBe(2);
    expect(await usedOn(db, next)).toBe(5);
    expect(summarize(cur)).toMatchObject({ total: 6, answered: 6, repeats: { planned: 1, done: 1 } });
    // Statistiques : réponses du premier passage réparties sur les deux jours, séance complète dans l'historique
    const stored = (await repo.getSession(db, cur.sessionId))!;
    const facts = collectAnswers([stored], (iso) => iso.slice(0, 10));
    expect(activity(facts, next, 2)).toEqual([{ day: D, libre: 0, revision: 2 }, { day: next, libre: 0, revision: 4 }]);
    expect(sessionHistory([stored])[0]).toMatchObject({ status: 'finished', answered: 6, total: 6, again: 1 });
  });

  it('les tests libres ne consomment pas le temps du jour', async () => {
    const { db, id } = await library(rowsOf('C', 5, 'N1'));
    await studyAll(db);
    await repo.setDailyMinutes(db, 5);
    await freeTest(db, id('C0'), 'good', D);
    expect(await usedOn(db, D)).toBe(0);
    expect((await previewPlan(db, await repo.loadAllMeta(db), D)).queue).toHaveLength(5);
  });
});

// ---------- B2 ----------

describe('B2 : la maîtrise d’une notion repose sur des preuves mesurées, pas sur les intervalles attribués', () => {
  it('cartes accélérées non encore retrouvées : pas des preuves, la carte suivante reste au rythme normal', async () => {
    const { db, id } = await library([...rowsOf('A', 5, 'N1'), ['X', 'Droit', 'T', 'N1', 'Nouvelle', 'R']]);
    const unit = (await repo.getCard(db, id('X')))!.pathKey;
    for (let i = 0; i < 5; i++) {
      // Accélérées à 30 jours il y a une semaine : intervalle attribué de 30 jours, jamais revues depuis
      await db.put('reviewStates', state(id(`A${i}`), addDays(D, 23), { intervalDays: 30, accel: 30 }));
      await seedLog(db, id(`A${i}`), unit, [[-10, 'good']]);
      await seedLog(db, id(`A${i}`), unit, [[-7, 'good']], { accel: 30, logId: `acc-${i}` });
    }
    await revise(db, [id('X')], ['good'], addDays(D, -3));
    await revise(db, [id('X')], ['good'], D);
    expect(await repo.getReviewState(db, id('X'))).toMatchObject({ intervalDays: 7, accel: 0 });
  });

  it('introduction en masse de nouvelles cartes : la maîtrise n’est pas diluée', async () => {
    const { db, id } = await library([...rowsOf('O', 5, 'N1'), ...rowsOf('X', 30, 'N1')]);
    const unit = (await repo.getCard(db, id('O0')))!.pathKey;
    await proveNotion(db, Array.from({ length: 5 }, (_, i) => id(`O${i}`)), unit);
    const fresh = Array.from({ length: 30 }, (_, i) => id(`X${i}`));
    await revise(db, fresh, fresh.map(() => 'good'), addDays(D, -3));
    await revise(db, [id('X0')], ['good'], D);
    expect(await repo.getReviewState(db, id('X0'))).toMatchObject({ intervalDays: 30, accel: 30 });
  });

  it('mise à jour par les nouvelles réussites et les nouveaux échecs', async () => {
    const { db, id } = await library([...rowsOf('O', 5, 'N1'), ...rowsOf('X', 5, 'N1')]);
    const unit = (await repo.getCard(db, id('O0')))!.pathKey;
    await proveNotion(db, Array.from({ length: 5 }, (_, i) => id(`O${i}`)), unit);
    // Deux échecs récents dans la notion : parfaitement → bien maîtrisée (14 jours)
    await revise(db, [id('X1'), id('X2')], ['again', 'again'], addDays(D, -2));
    await revise(db, [id('X0')], ['good'], addDays(D, -4));
    await revise(db, [id('X0')], ['good'], D);
    expect(await repo.getReviewState(db, id('X0'))).toMatchObject({ intervalDays: 14, accel: 14 });
    // Un troisième échec : notion insuffisante (rythme normal)
    await revise(db, [id('X3')], ['again'], addDays(D, 1));
    await revise(db, [id('X4')], ['good'], addDays(D, -1));
    await revise(db, [id('X4')], ['good'], addDays(D, 2));
    expect(await repo.getReviewState(db, id('X4'))).toMatchObject({ intervalDays: 7, accel: 0 });
    // Une carte prouvée ratée lors d'un vrai test à 30 jours n'est plus tenue
    await revise(db, [id('O0')], ['again'], addDays(D, 3));
    const x0 = (await repo.getCard(db, id('X0')))!;
    const tx = db.transaction(['cards', 'reviewLog']);
    const ev = notionEvidence(await repo.notionHistories(tx.objectStore('cards'), tx.objectStore('reviewLog'), x0));
    expect(ev).toMatchObject({ worked30: 5, held30: 4 });
  });

  it('historique antérieur à la v1.3 : seules les évaluations réellement enregistrées comptent', async () => {
    const { db, id } = await library([...rowsOf('O', 5, 'N1'), ['X', 'Droit', 'T', 'N1', 'Nouvelle', 'R']]);
    // États à 60 jours sans historique enregistré (aucune preuve mesurable) : rythme normal
    for (let i = 0; i < 5; i++) await db.put('reviewStates', state(id(`O${i}`), addDays(D, 40), { intervalDays: 60 }));
    await revise(db, [id('X')], ['good'], addDays(D, -3));
    await revise(db, [id('X')], ['good'], D);
    expect(await repo.getReviewState(db, id('X'))).toMatchObject({ intervalDays: 7, accel: 0 });
  });

  it('remplacement complet des cartes d’une notion : la maîtrise est conservée par les anciennes questions', async () => {
    const { db, id } = await library(rowsOf('O', 6, 'N1'));
    const unit = (await repo.getCard(db, id('O0')))!.pathKey;
    const ids = Array.from({ length: 6 }, (_, i) => id(`O${i}`));
    await proveNotion(db, ids, unit);
    for (const cid of ids) {
      const c = (await repo.getCard(db, cid))!;
      await repo.updateCard(db, { cardId: cid, expectedUpdatedAt: c.updatedAt, content: { ...c, question: `Nouvelle ${cid}`, rawQuestion: `Nouvelle ${cid}` }, now: at(addDays(D, -5)) });
    }
    // Chaque nouvelle question repart sans historique propre, et profite de la maîtrise de la notion
    await revise(db, [ids[0]!], ['good'], addDays(D, -3));
    expect(await repo.getReviewState(db, ids[0]!)).toMatchObject({ intervalDays: 3 });
    await revise(db, [ids[0]!], ['good'], D);
    expect(await repo.getReviewState(db, ids[0]!)).toMatchObject({ intervalDays: 30, accel: 30 });
  });
});

describe('B2, correction complémentaire : expositions en test libre sans effet', () => {
  const e = (off: number, rating: Rating, extra: Partial<HistoryEntry> = {}): HistoryEntry => ({
    cardId: 'c',
    day: addDays(D, off),
    at: at(addDays(D, off), '09'),
    rating,
    repeat: false,
    ...extra,
  });
  it('accélérée à 30 jours, QCM juste en test libre la veille, réussite en révision : pas une preuve de 30 jours', () => {
    const h = [e(0, 'good'), e(3, 'good', { accel: 30 }), e(32, 'good', { mode: 'libre', correct: true, noEffect: true }), e(33, 'good')];
    expect(retentionOf(h)).toMatchObject({ worked30: false, held30: false });
    // Même cas avec une question ouverte réussie en test libre, sans effet sur l'état
    const open = [e(0, 'good'), e(3, 'good', { accel: 30 }), e(32, 'good', { mode: 'libre', noEffect: true }), e(33, 'good')];
    expect(retentionOf(open)).toMatchObject({ worked30: false, held30: false });
    // Sans test libre la veille : la réussite à 30 jours reste une preuve
    expect(retentionOf([e(0, 'good'), e(3, 'good', { accel: 30 }), e(33, 'good')])).toMatchObject({ worked30: true, held30: true });
  });
  it('test libre le jour même, avant la révision : la révision ne prouve rien de plus', () => {
    const h = [e(0, 'good'), e(3, 'good', { accel: 30 }), { ...e(33, 'good', { mode: 'libre', correct: true, noEffect: true }), at: at(addDays(D, 33), '08') }, e(33, 'good')];
    expect(retentionOf(h)).toMatchObject({ worked30: false });
  });
  it('réussite en test libre sans effet après un long écart : ni preuve ni pénalité', () => {
    const h = [e(0, 'good'), e(3, 'good', { accel: 30 }), e(20, 'good', { mode: 'libre', noEffect: true })];
    expect(retentionOf(h)).toEqual({ worked14: false, held14: false, worked30: false, held30: false });
    // Un échec au même écart reste compté (palier atteint, non tenu)
    expect(retentionOf([e(0, 'good'), e(3, 'good', { accel: 30 }), e(20, 'again', { mode: 'libre' })])).toMatchObject({ worked14: true, held14: false });
  });
});

// ---------- I1 ----------

describe('I1 : contrôle automatique, échantillons propres à chaque rythme', () => {
  const add = (sm: AccelSamples, level: 0 | 14 | 30, count: number, failed: number, day = D) => {
    for (let i = 0; i < count; i++) sm = pushOutcome(sm, { day, level, failed: i < failed });
    return sm;
  };

  it('palier 30 en échec : suspendu, ses cas ne sont pas évincés par les autres rythmes ; essais d’une carte sur quatre', async () => {
    const { db, id } = await library([...rowsOf('O', 5, 'N1'), ...rowsOf('X', 12, 'N1')]);
    const unit = (await repo.getCard(db, id('O0')))!.pathKey;
    await proveNotion(db, Array.from({ length: 5 }, (_, i) => id(`O${i}`)), unit);
    // 30 cas au palier 30 dont 15 échecs, puis 1 000 cas au rythme normal (l'ancienne liste unique les aurait évincés)
    await repo.setSetting(db, ACCEL_OUTCOMES_KEY, add(add(add(emptySamples(), 0, 50, 5), 30, 30, 15), 0, 1000, 100));
    const xs = Array.from({ length: 12 }, (_, i) => id(`X${i}`));
    await revise(db, xs, xs.map(() => 'good'), addDays(D, -3));
    await revise(db, xs, xs.map(() => 'good'), D);
    for (const x of xs) {
      const s = (await repo.getReviewState(db, x))!;
      expect(s.accel).toBe(isProbe(x, 30) ? 30 : 14);
    }
  });

  it('échec en test libre avant l’échéance d’une carte accélérée : compté pour son palier', async () => {
    const { db, id } = await library(rowsOf('A', 1, 'N1'));
    await db.put('reviewStates', state(id('A0'), addDays(D, 20), { intervalDays: 30, accel: 30 }));
    await freeTest(db, id('A0'), 'again', D);
    const sm = await repo.getSetting<AccelSamples | null>(db, ACCEL_OUTCOMES_KEY, null);
    expect(sm).toEqual({ normal: [], d14: [], d30: [{ day: D, failed: true }] });
  });
});

// ---------- I2 ----------

describe('I2 : décision à la première série de deux bonnes réponses, même après un échec initial', () => {
  async function perfectNotion() {
    const lib = await library([...rowsOf('O', 5, 'N1'), ['X', 'Droit', 'T', 'N1', 'Nouvelle', 'R']]);
    const unit = (await repo.getCard(lib.db, lib.id('O0')))!.pathKey;
    await proveNotion(lib.db, Array.from({ length: 5 }, (_, i) => lib.id(`O${i}`)), unit);
    return lib;
  }

  it('échec, puis deux bonnes réponses à des jours différents : accélérée', async () => {
    const { db, id } = await perfectNotion();
    await revise(db, [id('X')], ['again'], addDays(D, -5));
    await revise(db, [id('X')], ['good'], addDays(D, -4));
    await revise(db, [id('X')], ['good'], D);
    expect(await repo.getReviewState(db, id('X'))).toMatchObject({ intervalDays: 30, accel: 30 });
  });

  it('révision anticipée (bibliothèque épuisée) : la décision s’applique aussi', async () => {
    const { db, id } = await perfectNotion();
    await revise(db, [id('X')], ['good'], addDays(D, -1)); // échéance dans 2 jours
    await revise(db, [id('X')], ['good'], D);
    expect(await repo.getReviewState(db, id('X'))).toMatchObject({ intervalDays: 30, accel: 30, lastReviewedDay: D });
  });

  it('carte accélérée puis ratée : retour au rythme normal, jamais de nouvelle accélération', async () => {
    const { db, id } = await perfectNotion();
    await revise(db, [id('X')], ['good'], addDays(D, -3));
    await revise(db, [id('X')], ['good'], D);
    await revise(db, [id('X')], ['again'], addDays(D, 30));
    await revise(db, [id('X')], ['good'], addDays(D, 31));
    await revise(db, [id('X')], ['good'], addDays(D, 34));
    const s = (await repo.getReviewState(db, id('X')))!;
    expect(s).toMatchObject({ intervalDays: 7, successStreak: 2 });
    expect(s.accel).toBeUndefined();
  });
});

// ---------- I3 ----------

describe('I3 : juste en test libre, puis « Correct » en révision un autre jour', () => {
  async function notionAt(level: 'none' | 'good' | 'perfect') {
    const lib = await library([...rowsOf('O', 5, 'N1'), ['X', 'Droit', 'T', 'N1', 'Nouvelle', 'R']]);
    const unit = (await repo.getCard(lib.db, lib.id('O0')))!.pathKey;
    const ids = Array.from({ length: 5 }, (_, i) => lib.id(`O${i}`));
    if (level === 'perfect') await proveNotion(lib.db, ids, unit);
    if (level === 'good') for (const o of ids.slice(0, 3)) await seedLog(lib.db, o, unit, [[-40, 'good'], [-20, 'good']]);
    return lib;
  }
  for (const [level, days] of [['none', 7], ['good', 14], ['perfect', 30]] as const) {
    it(`notion ${level === 'none' ? 'insuffisante' : level === 'good' ? 'bien maîtrisée' : 'parfaitement maîtrisée'} : ${days} jours`, async () => {
      const { db, id } = await notionAt(level);
      await freeTest(db, id('X'), 'good', addDays(D, -2));
      expect(await repo.getReviewState(db, id('X'))).toBeUndefined(); // un test libre ne crée jamais d'échéance
      await revise(db, [id('X')], ['good'], D);
      expect(await repo.getReviewState(db, id('X'))).toMatchObject({ intervalDays: days, dueDay: addDays(D, days), reviewCount: 1 });
    });
  }
  it('réponse juste le jour même seulement : pas de graine (première bonne réponse)', async () => {
    const { db, id } = await notionAt('perfect');
    await freeTest(db, id('X'), 'good', D);
    await revise(db, [id('X')], ['good'], D);
    expect(await repo.getReviewState(db, id('X'))).toMatchObject({ intervalDays: 3 });
  });
});

// ---------- I4 ----------

describe('I4 : cartes supprimées, reclassées et remplacées, sans double compte', () => {
  async function evidenceOf(db: DB, cardId: string) {
    const card = (await repo.getCard(db, cardId))!;
    const tx = db.transaction(['cards', 'reviewLog']);
    const groups = await repo.notionHistories(tx.objectStore('cards'), tx.objectStore('reviewLog'), card);
    await tx.done;
    return { groups, ev: notionEvidence(groups), level: notionLevel(notionEvidence(groups)) };
  }
  async function twoNotions() {
    const lib = await library([...rowsOf('A', 5, 'N1'), ['P', 'Droit', 'T', 'N1', 'Pivot 1', 'R'], ...rowsOf('B', 1, 'N2'), ['Q', 'Droit', 'T', 'N2', 'Pivot 2', 'R']]);
    const u1 = (await repo.getCard(lib.db, lib.id('A0')))!.pathKey;
    const u2 = (await repo.getCard(lib.db, lib.id('B0')))!.pathKey;
    await proveNotion(lib.db, Array.from({ length: 5 }, (_, i) => lib.id(`A${i}`)), u1);
    return { ...lib, u1, u2 };
  }

  it('carte reclassée : compte pour sa nouvelle notion seulement', async () => {
    const { db, id } = await twoNotions();
    expect((await evidenceOf(db, id('P'))).ev.worked30).toBe(5);
    const c = (await repo.getCard(db, id('A0')))!;
    await repo.updateCard(db, { cardId: c.cardId, expectedUpdatedAt: c.updatedAt, content: { ...c, notion: 'N2' }, now: at(D) });
    expect((await evidenceOf(db, id('P'))).ev.worked30).toBe(4);
    expect((await evidenceOf(db, id('Q'))).ev.worked30).toBe(1);
  });

  it('carte reclassée puis supprimée : ses preuves restent à sa dernière notion', async () => {
    const { db, id } = await twoNotions();
    const c = (await repo.getCard(db, id('A0')))!;
    await repo.updateCard(db, { cardId: c.cardId, expectedUpdatedAt: c.updatedAt, content: { ...c, notion: 'N2' }, now: at(D) });
    await repo.deleteCard(db, id('A0'));
    expect((await evidenceOf(db, id('P'))).ev.worked30).toBe(4);
    expect((await evidenceOf(db, id('Q'))).ev.worked30).toBe(1);
  });

  it('carte supprimée (seule ou avec sa collection) : ses preuves restent, une seule fois', async () => {
    const { db, id, collectionId } = await twoNotions();
    await repo.deleteCard(db, id('A0'));
    expect((await evidenceOf(db, id('P'))).ev.worked30).toBe(5);
    // Une autre collection reprend la même notion ; la première collection est supprimée
    await repo.commitImport(db, { kind: 'new', name: 'Autre' }, 'autre.csv', buildCards([['Z', 'Droit', 'T', 'N1', 'Autre', 'R']], M, {}).drafts, at(D));
    await repo.deleteCollection(db, collectionId);
    const z = (await repo.loadAllMeta(db)).find((m) => m.notion === 'N1')!.cardId;
    const after = await evidenceOf(db, z);
    expect(after.ev.worked30).toBe(5);
    expect(after.level).toBe('perfect');
  });

  it('carte remplacée : l’ancienne question reste une preuve pour la notion, pas pour la nouvelle question', async () => {
    const { db, id } = await twoNotions();
    const c = (await repo.getCard(db, id('A0')))!;
    await repo.updateCard(db, { cardId: c.cardId, expectedUpdatedAt: c.updatedAt, content: { ...c, question: 'Autre chose' }, now: at(D) });
    const { groups, ev } = await evidenceOf(db, id('P'));
    expect(ev.worked30).toBe(5); // l'ancienne question
    expect(groups.find((g) => g.cardId === id('A0'))!.entries).toEqual([]); // la nouvelle question : rien encore
    expect((await repo.getCard(db, id('A0')))!.historyFrom).toBe(at(D));
  });

  it('fusion de libellés : les preuves des cartes supprimées suivent la fusion', async () => {
    const { db, id, u2 } = await twoNotions();
    for (let i = 0; i < 5; i++) await repo.deleteCard(db, id(`A${i}`));
    const parentId = u2.split('\u001f').slice(0, 2).join('\u001f');
    const res = await repo.mergeLabels(db, { parentId, level: 'notion', from: ['N1'], to: 'N2', expectedCounts: { N1: 1 }, now: at(D) });
    expect(res.status).toBe('merged');
    const merged = await evidenceOf(db, id('Q'));
    expect(merged.ev.worked30).toBe(5);
    expect((await evidenceOf(db, id('P'))).ev.worked30).toBe(5); // P est maintenant dans N2 : mêmes preuves, une fois
    expect(await db.countFromIndex('reviewLog', 'byUnit', u2)).toBe(10);
  });

  it('lot B : même identifiant, question différente, progression réinitialisée à l’import → historique individuel neuf, notion conservée', async () => {
    const { db, id, collectionId } = await twoNotions();
    await revise(db, [id('P')], ['good'], addDays(D, -20));
    await revise(db, [id('P')], ['good'], addDays(D, -17));
    // Réimport : P devient une question entièrement différente ; l'utilisatrice choisit de réinitialiser
    const rows = [...rowsOf('A', 5, 'N1'), ['P', 'Droit', 'T', 'N1', 'Question sans rapport', 'Autre'], ...rowsOf('B', 1, 'N2'), ['Q', 'Droit', 'T', 'N2', 'Pivot 2', 'R']];
    await repo.commitImport(db, { kind: 'existing', collectionId }, 'lib.csv', buildCards(rows, M, {}).drafts, at(addDays(D, -5)));
    expect(await repo.getReviewState(db, id('P'))).toBeUndefined();
    await revise(db, [id('P')], ['good'], addDays(D, -3));
    await revise(db, [id('P')], ['good'], D);
    expect(await repo.getReviewState(db, id('P'))).toMatchObject({ intervalDays: 30, accel: 30 });
  });

  it('sauvegarde et restauration : champs de la v1.3 conservés ; sauvegarde 1.2 relue', async () => {
    const { db, id } = await twoNotions();
    const c = (await repo.getCard(db, id('A0')))!;
    await repo.updateCard(db, { cardId: c.cardId, expectedUpdatedAt: c.updatedAt, content: { ...c, question: 'Autre chose' }, now: at(D) });
    await revise(db, [id('P')], ['good'], addDays(D, -3));
    await revise(db, [id('P')], ['good'], D);
    const backup = await buildBackup(db, at(D));
    const parsed = parseBackup(JSON.stringify({ ...backup, checksum: backupChecksum(backup) }));
    if (!parsed.ok) throw new Error(parsed.errors.join(' '));
    const copy = await openFlashcardsDb(`lotA-corr-copy-${++n}`);
    await restoreBackup(copy, parsed.data);
    expect((await repo.getCard(copy, id('A0')))!.historyFrom).toBe(at(D));
    expect((await repo.getReviewLogForCard(copy, id('P'))).at(-1)).toMatchObject({ accel: 30, unit: (await repo.getCard(db, id('P')))!.pathKey });
    expect(await copy.getAll('reviewLog')).toEqual(await db.getAll('reviewLog'));
    // Champs invalides refusés
    const bad = { ...backup, reviewLog: backup.reviewLog.map((l, i) => (i === 0 ? { ...l, accel: 7 } : l)) };
    expect(parseBackup(JSON.stringify({ ...bad, checksum: backupChecksum(bad as typeof backup) })).ok).toBe(false);
  });
});

// ---------- Mécanismes conservés ----------

describe('alternance des matières sans retard durable d’une matière', () => {
  const meta = (id: string, matiere: string) => ({ cardId: id, collectionId: 'col', matiere, theme: 'T', notion: 'N', formatQuestion: 'open', sourceRow: 1 }) as CardMeta;
  const ctx = { dailyMinutes: 6, remaining: 6, newToday: MIN_NEW_PER_DAY };
  it('cartes dues choisies par ancienneté, puis présentées en alternant les matières', () => {
    const a = Array.from({ length: 6 }, (_, i) => meta(`A${i}`, 'Grosse matière'));
    const b = Array.from({ length: 3 }, (_, i) => meta(`B${i}`, 'Petite matière'));
    const states = new Map<string, ReviewState>([
      ...a.map((m, i) => [m.cardId, state(m.cardId, addDays(D, -10 + i))] as const),
      ...b.map((m) => [m.cardId, state(m.cardId, addDays(D, -1))] as const),
    ]);
    // Les 6 plus anciennes sont toutes de la grosse matière : avant correction, l'alternance en prenait 3 de chaque
    expect(planDay([...a, ...b], states, D, ctx).due).toEqual(['A0', 'A1', 'A2', 'A3', 'A4', 'A5']);
    states.set('B0', state('B0', addDays(D, -8)));
    expect(planDay([...a, ...b], states, D, ctx).due).toEqual(['A0', 'B0', 'A1', 'A2', 'A3', 'A4']);
  });
});
