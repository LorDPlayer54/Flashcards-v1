// v1.3 (lot C) : produit `sauvegarde-1.2.0-fictive.ts`, sauvegarde écrite par le code de la version 1.2.0 elle-même
// (import, révisions sur plusieurs jours, test libre, test en pause, carte réinitialisée, carte supprimée, programme
// étudié, réglages), à partir de cartes fictives. Le fichier produit sert aux tests de compatibilité du lot C.
// Lancement (sources 1.2.0 nécessaires) : FIXTURE_V120=/chemin/vers/1.2.0/src npx vitest run src/backup/fixtures/v120.gen.test.ts
import 'fake-indexeddb/auto';
import { writeFileSync } from 'node:fs';
import { describe, it } from 'vitest';

const V120 = process.env.FIXTURE_V120;
const OUT = new URL('./sauvegarde-1.2.0-fictive.ts', import.meta.url).pathname;

/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!V120)('sauvegarde produite par la version 1.2.0', () => {
  it('génère le fichier de test', async () => {
    const load = (p: string) => import(/* @vite-ignore */ `${V120}/${p}`) as Promise<any>;
    const [{ openFlashcardsDb }, repo, { buildCards }, session, { SessionController }, { buildBackup }, { ROOT_ID }] = await Promise.all([
      load('storage/db.ts'),
      load('storage/repo.ts'),
      load('imports/buildCards.ts'),
      load('tests/session.ts'),
      load('tests/sessionController.ts'),
      load('backup/export.ts'),
      load('taxonomy/tree.ts'),
    ]);
    const at = (day: string, hh = '10') => `${day}T${hh}:00:00.000Z`;
    const day = (k: number) => new Date(Date.UTC(2026, 9, 1 + k)).toISOString().slice(0, 10);
    const CFG = { count: null, format: 'all', order: 'library' };
    const M = { externalId: 0, matiere: 1, theme: 2, notion: 3, question: 4, reponse: 5 };
    const rows = [
      ['E1', 'Économie', 'Monnaie', 'Inflation', 'Définissez l’inflation.', 'Hausse générale et durable du niveau des prix.'],
      ['E2', 'Économie', 'Monnaie', 'Inflation', 'Qu’est-ce que la déflation ?', 'Baisse générale et durable du niveau des prix.'],
      ['E3', 'Économie', 'Monnaie', 'Banque centrale', 'Quel est l’objectif principal de la BCE ?', 'La stabilité des prix.'],
      ['E4', 'Économie', 'Monnaie', 'Banque centrale', 'Citez les trois fonctions de la monnaie.', 'Unité de compte, intermédiaire des échanges, réserve de valeur.'],
      ['E5', 'Économie', 'Croissance', 'PIB', 'Que mesure le PIB ?', 'La richesse produite sur le territoire pendant une année.'],
      ['E6', 'Économie', 'Croissance', 'PIB', 'Variation du PIB de la France en 2009 ?\nA) −2,9 %  B) 2,9 %  C) 0 %', 'A) −2,9 %'],
      ['D1', 'Droit public', 'Institutions', 'Conseil constitutionnel', 'Qui peut saisir le Conseil constitutionnel avant promulgation ?', '60 députés ou 60 sénateurs.'],
      ['D2', 'Droit public', 'Institutions', 'Conseil constitutionnel', 'Combien de membres nommés compte le Conseil constitutionnel ?', 'Neuf.'],
      ['D3', 'Droit public', 'Institutions', 'Parlement', 'Quelle chambre a le dernier mot ?', 'L’Assemblée nationale.'],
      ['D4', 'Droit public', 'Institutions', 'Parlement', 'Quelle est la durée du mandat d’un sénateur ?', 'Six ans.'],
      ['C1', 'Calcul', 'Fractions', 'Simplification', 'Simplifier 6/8.', '3/4'],
      ['C2', 'Calcul', 'Fractions', 'Simplification', 'Combien font 1/2 + 1/4 ?', '3/4'],
    ];
    const db = await openFlashcardsDb(`v120-fixture-${Date.now()}`);
    const out = await repo.commitImport(db, { kind: 'new', name: 'Révisions fictives' }, 'revisions_fictives.csv', buildCards(rows, M, {}).drafts, at(day(0), '08'));
    const cards = await repo.getCardsOfCollection(db, out.collectionId);
    const id = (ext: string) => cards.find((c: any) => c.externalId === ext)!.cardId as string;
    await repo.setNewPerDay(db, 6);

    const revise = async (ids: string[], ratings: string[], d: string) => {
      const s0 = session.createSession({ kind: 'node', nodeId: ROOT_ID }, 'Révision', CFG, ids, at(d, '09'), 'revision');
      await repo.startNewSession(db, s0, at(d, '09'));
      const ctl = new SessionController(s0, (x: any) => repo.saveRevisionTransition(db, x, d, at(d)));
      let s = s0;
      const step = async (next: any) => (s = (await ctl.apply(next)).session);
      for (let i = 0; i < ids.length; i++) await step(session.advance(session.recordAnswer(s, ids[i], session.selfEvaluate(ratings[i], at(d))), at(d)));
      while (s.status === 'in_progress') await step(session.advance(session.recordAnswer(s, s.repeatIds[s.currentIndex - s.cardIds.length], session.selfEvaluate('good', at(d))), at(d)));
    };
    const freeTest = async (ids: string[], ratings: string[], d: string, pause = false) => {
      const t = session.createSession({ kind: 'node', nodeId: ROOT_ID }, 'Test libre', pause ? { ...CFG, timer: { mode: 'elapsed' } } : CFG, ids, at(d, '08'), 'libre');
      await repo.startNewSession(db, t, at(d, '08'));
      let s = t;
      let rev = 1;
      const n = pause ? ids.length - 1 : ids.length;
      for (let i = 0; i < n; i++) {
        s = { ...session.advance(session.recordAnswer(s, ids[i]!, session.selfEvaluate(ratings[i], at(d, '08'))), at(d, '08')), revision: rev++ };
        await repo.saveEvaluatedTransition(db, s, d, at(d, '08'));
      }
      if (pause) await repo.saveSession(db, { ...session.pauseSession(s, at(d, '08')), revision: rev });
    };

    await revise([id('E1'), id('E2'), id('E3'), id('D1'), id('D2'), id('C1')], ['good', 'good', 'again', 'good', 'easy', 'good'], day(1));
    await revise([id('E3'), id('E4'), id('D3'), id('C2')], ['good', 'good', 'again', 'good'], day(2));
    await freeTest([id('E5'), id('E6'), id('D4')], ['good', 'again', 'good'], day(3));
    await revise([id('E1'), id('E2'), id('D1'), id('D3'), id('C1')], ['good', 'again', 'good', 'good', 'good'], day(4));
    await revise([id('E3'), id('E4'), id('D2'), id('E5')], ['good', 'good', 'good', 'good'], day(8));
    // Carte modifiée avec réinitialisation (choix proposé par la 1.2.0) : état effacé, historique conservé
    const c2 = (await repo.getCard(db, id('C2')))!;
    await repo.updateCard(db, { cardId: c2.cardId, expectedUpdatedAt: c2.updatedAt, content: { ...c2, question: 'Combien font 1/3 + 1/6 ?', reponse: '1/2' }, resetReview: true, now: at(day(9), '12') });
    // Carte supprimée après des révisions : la 1.2.0 garde son historique
    await revise([id('D4')], ['good'], day(10));
    await repo.deleteCard(db, id('D4'));
    await revise([id('E1'), id('D1'), id('C1'), id('E6')], ['good', 'good', 'again', 'good'], day(12));
    await repo.saveStudiedProgram(db, new Set(cards.filter((c: any) => c.matiere !== 'Calcul').map((c: any) => c.pathKey)), at(day(12), '18'));
    await repo.setSetting(db, 'appearance', { theme: 'dark', text: 'large' });
    await repo.setSetting(db, 'defaultCorrection', 'end');
    await repo.setSetting(db, 'lastBackupAt', at(day(5), '20'));
    // Test libre laissé en pause
    await freeTest([id('E2'), id('D2'), id('C1')], ['good', 'good', 'good'], day(13), true);

    const backup = await buildBackup(db, at(day(13), '18'));
    const text = JSON.stringify(backup);
    writeFileSync(
      OUT,
      `// Sauvegarde écrite par la version 1.2.0 (code de la version publiée), à partir de cartes fictives.\n` +
        `// Produite par v120.gen.test.ts ; ne pas modifier à la main.\n` +
        `export const SAUVEGARDE_120 = ${JSON.stringify(text)};\n`,
    );
  });
});
