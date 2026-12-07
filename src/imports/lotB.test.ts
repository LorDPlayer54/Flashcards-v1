// v1.3 (lot B, décembre 2026) : import et modification de cartes sans question. Effets du classement automatique par le
// chemin de production (stockage IndexedDB) : changement léger, reformulation vérifiée le lendemain, question
// différente repartie comme nouvelle ; remplacements successifs d'une question sous le même identifiant.
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import type { Card, TestSession } from '../domain/types';
import { buildCards } from './buildCards';
import { openFlashcardsDb, type DB } from '../storage/db';
import * as repo from '../storage/repo';
import { buildBackup } from '../backup/export';
import { backupChecksum, parseBackup } from '../backup/archive';
import { restoreBackup } from '../backup/restore';
import { ROOT_ID } from '../taxonomy/tree';
import { advance, createSession, recordAnswer, selfEvaluate } from '../tests/session';
import { SessionController } from '../tests/sessionController';
import { notionEvidence } from '../review/acceleration';
import { planDay } from '../review/queue';
import { addDays, type Rating, type ReviewState } from '../review/schedule';

const D = '2026-12-10';
const at = (day: string, hh = '10') => `${day}T${hh}:00:00.000Z`;
const CFG = { count: null, format: 'all', order: 'library' } as const;
const M = { externalId: 0, matiere: 1, theme: 2, notion: 3, question: 4, reponse: 5 } as const;

let n = 0;
async function library(rows: string[][]) {
  const db = await openFlashcardsDb(`lotB-${++n}`);
  const out = await repo.commitImport(db, { kind: 'new', name: 'Lib' }, 'lib.csv', buildCards(rows, M, {}).drafts, at(addDays(D, -200)));
  const card = async (ext: string) => (await repo.getCardsOfCollection(db, out.collectionId)).find((c) => c.externalId === ext)!;
  return { db, collectionId: out.collectionId, card };
}
const ROWS = [
  ['BCE', 'Économie', 'Monnaie', 'Banque centrale', 'Définissez l’inflation.', 'Hausse générale et durable du niveau des prix.'],
  ['MON', 'Économie', 'Monnaie', 'Banque centrale', 'Citez les trois fonctions de la monnaie.', 'Unité de compte, intermédiaire des échanges, réserve de valeur.'],
  ['TAUX', 'Économie', 'Monnaie', 'Banque centrale', 'Quel est l’objectif principal de la BCE ?', 'La stabilité des prix.'],
];
const state = (cardId: string, dueDay: string, intervalDays: number): ReviewState => ({
  cardId,
  status: 'review',
  reviewCount: 4,
  lapses: 0,
  successStreak: 4,
  lastRating: 'good',
  intervalDays,
  firstReviewedDay: addDays(D, -60),
  lastReviewedAt: at(addDays(dueDay, -intervalDays)),
  lastReviewedDay: addDays(dueDay, -intervalDays),
  dueDay,
});

async function revise(db: DB, ids: string[], ratings: Rating[], today: string) {
  const s0 = createSession({ kind: 'node', nodeId: ROOT_ID }, 'R', CFG, ids, at(today, '09'), 'revision');
  await repo.startNewSession(db, s0, at(today, '09'));
  const ctl = new SessionController(s0, (x) => repo.saveRevisionTransition(db, x, today, at(today)));
  let s = s0;
  const step = async (next: TestSession) => (s = ((await ctl.apply(next)) as { session: TestSession }).session);
  for (let i = 0; i < ids.length; i++) await step(advance(recordAnswer(s, ids[i]!, selfEvaluate(ratings[i]!, at(today))), at(today)));
  while (s.status === 'in_progress') await step(advance(recordAnswer(s, s.repeatIds![s.currentIndex - s.cardIds.length]!, selfEvaluate('good', at(today))), at(today)));
}
async function freeTest(db: DB, cardId: string, rating: Rating, day: string) {
  const t = createSession({ kind: 'node', nodeId: ROOT_ID }, 'Test', CFG, [cardId], at(day, '08'), 'libre');
  await repo.startNewSession(db, t, at(day, '08'));
  await repo.saveEvaluatedTransition(db, { ...advance(recordAnswer(t, cardId, selfEvaluate(rating, at(day, '08'))), at(day, '08')), revision: 1 }, day, at(day, '08'));
}
const edit = (db: DB, c: Card, over: Partial<Card>, day: string, hh = '12') =>
  repo.updateCard(db, { cardId: c.cardId, expectedUpdatedAt: c.updatedAt, content: { ...c, ...over }, now: at(day, hh), today: day });

describe('modification dans l’application : effet décidé automatiquement', () => {
  it('changement léger : progression intacte', async () => {
    const { db, card } = await library(ROWS);
    const c = await card('MON');
    await db.put('reviewStates', state(c.cardId, addDays(D, 20), 30));
    await edit(db, c, { question: 'Donnez les trois fonctions de la monnaie.' }, D);
    expect(await repo.getReviewState(db, c.cardId)).toEqual(state(c.cardId, addDays(D, 20), 30));
    expect((await repo.getCard(db, c.cardId))!.historyFrom).toBeUndefined();
  });

  it('reformulation : proposée le lendemain ; réussie, elle reprend sa place ; ratée, elle repart normalement', async () => {
    const { db, card } = await library(ROWS);
    const c = await card('BCE');
    const before = state(c.cardId, addDays(D, 20), 30);
    await db.put('reviewStates', before);
    await edit(db, c, { question: 'Qu’appelle-t-on inflation ?' }, D);
    expect(await repo.getReviewState(db, c.cardId)).toEqual({ ...before, checkDay: addDays(D, 1) });
    const metas = await repo.loadAllMeta(db);
    const states = await repo.loadReviewStates(db);
    const ctx = { dailyMinutes: 10, remaining: 10, newToday: 3 };
    expect(planDay(metas, states, D, ctx).due).not.toContain(c.cardId);
    expect(planDay(metas, states, addDays(D, 1), ctx).due).toContain(c.cardId);
    // Réussie : même échéance, même palier, vérification effacée
    await revise(db, [c.cardId], ['good'], addDays(D, 1));
    const ok = (await repo.getReviewState(db, c.cardId))!;
    expect(ok).toMatchObject({ dueDay: before.dueDay, intervalDays: 30, successStreak: 4, lastReviewedDay: addDays(D, 1) });
    expect(ok.checkDay).toBeUndefined();
    // Autre reformulation, ratée : rythme normal
    const c2 = (await repo.getCard(db, c.cardId))!;
    await edit(db, c2, { question: 'Que désigne le terme inflation ?' }, addDays(D, 2));
    await revise(db, [c.cardId], ['again'], addDays(D, 3));
    expect(await repo.getReviewState(db, c.cardId)).toMatchObject({ intervalDays: 1, lapses: 1, dueDay: addDays(D, 4) });
  });

  it('reformulation d’une carte déjà proche de son échéance : rien à avancer', async () => {
    const { db, card } = await library(ROWS);
    const c = await card('BCE');
    await db.put('reviewStates', state(c.cardId, addDays(D, 1), 7));
    await edit(db, c, { question: 'Qu’appelle-t-on inflation ?' }, D);
    expect((await repo.getReviewState(db, c.cardId))!.checkDay).toBeUndefined();
  });

  it('question différente : la carte repart comme nouvelle ; sa réussite passée en test libre ne compte pas pour la nouvelle question', async () => {
    const { db, card } = await library(ROWS);
    const c = await card('TAUX');
    await freeTest(db, c.cardId, 'good', addDays(D, -3)); // première bonne réponse de l'ancienne question
    await edit(db, c, { question: 'Qui préside la Banque centrale européenne ?', reponse: 'Christine Lagarde.' }, addDays(D, -2));
    expect((await repo.getCard(db, c.cardId))!.historyFrom).toBe(at(addDays(D, -2), '12'));
    await revise(db, [c.cardId], ['good'], D);
    expect(await repo.getReviewState(db, c.cardId)).toMatchObject({ intervalDays: 3, successStreak: 1 }); // pas 7 jours
  });
});

describe('import : aperçu sans case à cocher, effets automatiques', () => {
  it('chaque carte modifiée est classée ; résumé ajoutées / mises à jour', async () => {
    const { db, collectionId, card } = await library(ROWS);
    for (const ext of ['BCE', 'MON', 'TAUX']) await db.put('reviewStates', state((await card(ext)).cardId, addDays(D, 20), 30));
    const v2 = [
      ['BCE', 'Économie', 'Monnaie', 'Banque centrale', 'Qu’appelle-t-on inflation ?', 'Hausse générale et durable du niveau des prix.'],
      ['MON', 'Économie', 'Monnaie', 'Banque centrale', 'Citez les trois fonctions de la monnaie !', 'Unité de compte, intermédiaire des échanges, réserve de valeur.'],
      ['TAUX', 'Économie', 'Monnaie', 'Banque centrale', 'Quel est le taux de TVA normal en France ?', '20 %'],
      ['NEW', 'Économie', 'Monnaie', 'Banque centrale', 'Qui préside la BCE ?', 'Christine Lagarde.'],
    ];
    const res = await repo.commitImport(db, { kind: 'existing', collectionId }, 'lib.csv', buildCards(v2, M, {}).drafts, at(D), { today: D });
    expect(res).toMatchObject({ added: 1, updated: 3, replaced: 1, toVerify: 1 });
    expect(res.plan.toUpdate.map((u) => [u.existing.externalId, u.change])).toEqual([
      ['BCE', 'reworded'],
      ['MON', 'none'],
      ['TAUX', 'different'],
    ]);
    expect((await repo.getReviewState(db, (await card('BCE')).cardId))!.checkDay).toBe(addDays(D, 1));
    expect((await repo.getReviewState(db, (await card('MON')).cardId))!.checkDay).toBeUndefined();
    expect(await repo.getReviewState(db, (await card('TAUX')).cardId)).toBeUndefined();
  });
});

describe('remplacements successifs sous le même identifiant', () => {
  it('chaque question remplacée garde ses propres preuves ; la progression individuelle ne porte que sur la question actuelle', async () => {
    const rows = [...Array.from({ length: 4 }, (_, i) => [`O${i}`, 'Droit', 'Institutions', 'Conseil constitutionnel', `Question ancienne ${i} sur le Conseil`, `Réponse ${i}`]), ['X', 'Droit', 'Institutions', 'Conseil constitutionnel', 'Qui peut saisir le Conseil constitutionnel ?', '60 députés ou 60 sénateurs.']];
    const { db, card } = await library(rows);
    const x0 = await card('X');
    const unit = x0.pathKey;
    // Question d'origine : retrouvée et réussie après 35 jours (palier de 30 jours tenu), historique antérieur à la v1.3
    for (const [off, rating] of [[-120, 'good'], [-85, 'good']] as const)
      await db.put('reviewLog', { logId: `x0${off}`, cardId: x0.cardId, sessionId: 's', at: at(addDays(D, off), '09'), day: addDays(D, off), rating, repeat: false, intervalDays: 30, dueDay: addDays(D, off + 30), unit });
    await db.put('reviewStates', state(x0.cardId, addDays(D, 10), 60));
    // 1er remplacement : autre question, deux réussites
    await edit(db, x0, { question: 'Combien de membres compte le Conseil constitutionnel ?', reponse: 'Neuf membres nommés.' }, addDays(D, -40));
    const x1 = await card('X');
    expect(x1.historyFrom).toBe(at(addDays(D, -40), '12'));
    await revise(db, [x1.cardId], ['good'], addDays(D, -39));
    await revise(db, [x1.cardId], ['good'], addDays(D, -36));
    // 2e remplacement : encore une autre question, une réussite
    await edit(db, x1, { question: 'Quelle est la durée du mandat des membres du Conseil constitutionnel ?', reponse: 'Neuf ans, non renouvelable.' }, addDays(D, -5));
    const x2 = await card('X');
    expect(x2.historyFrom).toBe(at(addDays(D, -5), '12'));
    await revise(db, [x2.cardId], ['good'], addDays(D, -3));

    const groupsSeenBy = async (other: Card) => {
      const tx = db.transaction(['cards', 'reviewLog']);
      const g = await repo.notionHistories(tx.objectStore('cards'), tx.objectStore('reviewLog'), other);
      await tx.done;
      return g.filter((x) => x.cardId.startsWith(x0.cardId)).map((x) => [x.cardId.slice(x0.cardId.length), x.entries.length]).sort();
    };
    const o0 = await card('O0');
    // Trois questions, trois groupes : origine (2 évaluations), 1er remplacement (2), question actuelle (1)
    expect(await groupsSeenBy(o0)).toEqual([
      ['', 1],
      [`|${x1.historyFrom}`, 2],
      ['|origine', 2],
    ]);
    // Évaluations enregistrées avec leur question
    const log = await repo.getReviewLogForCard(db, x0.cardId);
    expect(log.filter((e) => e.questionFrom === x1.historyFrom)).toHaveLength(2);
    expect(log.filter((e) => e.questionFrom === x2.historyFrom)).toHaveLength(1);
    // Preuves de la notion : la question d'origine tient son palier de 30 jours ; les autres ne s'y mêlent pas
    const tx = db.transaction(['cards', 'reviewLog']);
    const ev = notionEvidence(await repo.notionHistories(tx.objectStore('cards'), tx.objectStore('reviewLog'), o0));
    expect(ev).toMatchObject({ worked30: 1, held30: 1 });
    // Progression individuelle : la question actuelle a sa propre première série (décision prise pour elle seule)
    await revise(db, [x2.cardId], ['good'], D);
    const last = (await repo.getReviewLogForCard(db, x0.cardId)).at(-1)!;
    expect(last).toMatchObject({ questionFrom: x2.historyFrom, accel: 0 });
    // Après suppression de la carte, les trois questions restent distinctes
    await repo.deleteCard(db, x0.cardId);
    expect(await groupsSeenBy(o0)).toEqual([
      [`|${x1.historyFrom}`, 2],
      [`|${x2.historyFrom}`, 2],
      ['|origine', 2],
    ]);
  });

  it('sauvegarde et restauration : question évaluée et vérification conservées ; valeurs invalides refusées', async () => {
    const { db, card } = await library(ROWS);
    const c = await card('BCE');
    await db.put('reviewStates', state(c.cardId, addDays(D, 20), 30));
    await edit(db, c, { question: 'Qu’appelle-t-on inflation ?' }, D);
    const t = await card('TAUX');
    await edit(db, t, { question: 'Qui préside la BCE ?', reponse: 'Christine Lagarde.' }, addDays(D, -3));
    await revise(db, [t.cardId], ['good'], addDays(D, -2));
    const backup = await buildBackup(db, at(D));
    const parsed = parseBackup(JSON.stringify({ ...backup, checksum: backupChecksum(backup) }));
    if (!parsed.ok) throw new Error(parsed.errors.join(' '));
    const copy = await openFlashcardsDb(`lotB-copy-${++n}`);
    await restoreBackup(copy, parsed.data);
    expect((await repo.getReviewState(copy, c.cardId))!.checkDay).toBe(addDays(D, 1));
    expect((await repo.getReviewLogForCard(copy, t.cardId))[0]).toMatchObject({ questionFrom: (await card('TAUX')).historyFrom });
    const bad = { ...backup, reviewStates: backup.reviewStates.map((s) => ({ ...s, checkDay: 3 })) };
    expect(parseBackup(JSON.stringify({ ...bad, checksum: backupChecksum(bad as unknown as typeof backup) })).ok).toBe(false);
  });
});
