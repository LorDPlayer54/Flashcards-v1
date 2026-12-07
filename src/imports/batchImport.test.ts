// Retours d'essai du 7 décembre 2026 : import de plusieurs fichiers en une fois.
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import type { Card } from '../domain/types';
import { openFlashcardsDb } from '../storage/db';
import * as repo from '../storage/repo';
import { baseName, planBatch, runBatch, type BatchCollection, type BatchFile } from './batchImport';
import { parseCsvText, type ParsedCsv } from './csvParse';

const HEAD = 'ID,Matière,Thème,Notion,Question,Réponse';
const text = (t: string): ParsedCsv => ({ ...parseCsvText(t), encoding: 'utf-8', hadBom: false });
const csv = (...rows: string[]) => text([HEAD, ...rows].join('\n') + '\n');
const file = (name: string, ...rows: string[]): BatchFile => ({ name, parsed: csv(...rows) });
const none = async (): Promise<Card[]> => [];

const ECO = ['E1,Économie,Monnaie,Inflation,Définissez l’inflation.,Hausse générale des prix.', 'E2,Économie,Monnaie,BCE,Objectif de la BCE ?,La stabilité des prix.'];
const DROIT = ['D1,Droit,Constitution,Normes,Qu’est-ce que le bloc de constitutionnalité ?,Normes de valeur constitutionnelle.'];

describe('import groupé : analyse', () => {
  it('propose une nouvelle collection par fichier et compte les cartes', async () => {
    const plan = await planBatch([file('economie_fictif.csv', ...ECO), file('droit.csv', ...DROIT)], [], none);
    expect(plan.map((e) => [e.status, e.destination, e.toWrite])).toEqual([
      ['ready', 'Nouvelle collection « economie fictif »', 2],
      ['ready', 'Nouvelle collection « droit »', 1],
    ]);
    expect(baseName('anglais_fictif.csv')).toBe('anglais fictif');
  });

  it('met à jour la collection qui contient déjà ce fichier (jamais la collection des cartes saisies)', async () => {
    const cols: BatchCollection[] = [
      { collectionId: 'man', name: 'Mes cartes', sourceFiles: ['droit.csv'], manual: true },
      { collectionId: 'eco', name: 'Économie', sourceFiles: ['ancien.csv', 'economie.csv'] },
    ];
    const plan = await planBatch([file('economie.csv', ...ECO), file('droit.csv', ...DROIT)], cols, none);
    expect(plan[0]).toMatchObject({ existing: true, destination: 'Mise à jour de « Économie »' });
    expect(plan[0]!.analysis!.params).toMatchObject({ targetKind: 'existing', existingId: 'eco' });
    expect(plan[1]).toMatchObject({ existing: false, destination: 'Nouvelle collection « droit »' });
  });

  it('demande une vérification pour un fichier illisible, refusé ou sans colonnes reconnues', async () => {
    const plan = await planBatch(
      [
        { name: 'casse.csv', readError: 'accès refusé' },
        { name: 'entete.csv', parsed: text('"ID,Question\nA,B\n') },
        { name: 'colonnes.csv', parsed: text('A,B\nx,y\n') },
        file('ok.csv', ...DROIT),
      ],
      [],
      none,
    );
    expect(plan.map((e) => e.status)).toEqual(['check', 'check', 'check', 'ready']);
    expect(plan[0]!.reasons[0]).toContain('accès refusé');
    expect(plan[2]!.reasons[0]).toContain('Colonnes à vérifier');
  });

  it('demande une vérification quand deux fichiers vont dans la même collection', async () => {
    const cols: BatchCollection[] = [{ collectionId: 'eco', name: 'Économie', sourceFiles: ['eco.csv', 'eco2.csv'] }];
    const plan = await planBatch([file('eco.csv', ...ECO), file('eco2.csv', ...ECO), file('a-b.csv', ...DROIT), file('a_b.csv', ...DROIT)], cols, none);
    expect(plan.map((e) => e.status)).toEqual(['check', 'check', 'check', 'check']);
    expect(plan[0]!.reasons.join(' ')).toContain('même collection');
    expect(plan[2]!.reasons.join(' ')).toContain('même nom de collection');
  });

  it('signale « rien à importer » et les lignes exclues', async () => {
    const existing = (
      await import('./buildCards')
    ).buildCards(csv(...ECO).rows, { externalId: 0, matiere: 1, theme: 2, notion: 3, question: 4, reponse: 5 }, {}).drafts.map(
      (d, i) => ({ ...d, cardId: `c${i}`, collectionId: 'eco', pathKey: '', sourceFile: 'eco.csv', createdAt: '', updatedAt: '' }) as Card,
    );
    const cols: BatchCollection[] = [{ collectionId: 'eco', name: 'Économie', sourceFiles: ['eco.csv'] }];
    const plan = await planBatch(
      [file('eco.csv', ...ECO), file('trous.csv', 'T1,Droit,X,Y,,Réponse sans question', ...DROIT)],
      cols,
      async () => existing,
    );
    expect(plan[0]).toMatchObject({ status: 'nothing', toWrite: 0 });
    expect(plan[1]).toMatchObject({ status: 'ready', toWrite: 1 });
    expect(plan[1]!.notes.join(' ')).toContain('1 ligne exclue');
  });

  it('demande une vérification avant de remplacer une carte modifiée dans l’application', async () => {
    const cols: BatchCollection[] = [{ collectionId: 'eco', name: 'Économie', sourceFiles: ['eco.csv'] }];
    const base = { collectionId: 'eco', matiere: 'Économie', theme: 'Monnaie', notion: 'Inflation', formatQuestion: 'open', sourceFile: 'eco.csv' };
    const existing = [
      { ...base, cardId: 'c1', externalId: 'E1', question: 'Ancienne question ?', reponse: 'Ancienne réponse.', contentHash: 'x', editedAt: '2026-12-01T10:00:00Z' },
    ] as unknown as Card[];
    const plan = await planBatch([file('eco.csv', ...ECO)], cols, async () => existing);
    expect(plan[0]!.status).toBe('check');
    expect(plan[0]!.reasons.join(' ')).toContain('modifiée dans l');
  });
});

describe('import groupé : enregistrement', () => {
  it('importe chaque fichier dans sa transaction et poursuit après un échec', async () => {
    const results = await runBatch(
      [
        { index: 0, name: 'a.csv' },
        { index: 1, name: 'b.csv' },
        { index: 2, name: 'c.csv' },
      ] as never,
      async (e) => {
        if (e.name === 'b.csv') throw new Error('quota dépassé');
        return e.name;
      },
    );
    expect(results).toEqual([
      { index: 0, name: 'a.csv', outcome: 'a.csv' },
      { index: 1, name: 'b.csv', error: 'quota dépassé' },
      { index: 2, name: 'c.csv', outcome: 'c.csv' },
    ]);
  });

  it('réimporter les mêmes fichiers met à jour leurs collections, sans doublon ni suppression', async () => {
    const db = await openFlashcardsDb('batch-1');
    const files = [file('economie.csv', ...ECO), file('droit.csv', ...DROIT)];
    const commit = (e: Awaited<ReturnType<typeof planBatch>>[number]) => {
      const p = e.analysis!.params;
      const target = p.targetKind === 'new' ? { kind: 'new' as const, name: p.newName } : { kind: 'existing' as const, collectionId: p.existingId };
      return repo.commitImport(db, target, e.name, e.analysis!.build.drafts, '2026-12-07T10:00:00.000Z');
    };
    const load = (id: string) => repo.getCardsOfCollection(db, id);

    const first = await planBatch(files, await repo.listCollections(db), load);
    const r1 = await runBatch(first.filter((e) => e.status === 'ready'), commit);
    expect(r1.map((r) => r.outcome?.added)).toEqual([2, 1]);

    // Second passage : fichier d'économie complété d'une carte, fichier de droit inchangé
    const again = [file('economie.csv', ...ECO, 'E3,Économie,Monnaie,Masse,Qu’est-ce que M3 ?,Un agrégat monétaire.'), file('droit.csv', ...DROIT)];
    const second = await planBatch(again, await repo.listCollections(db), load);
    expect(second.map((e) => [e.status, e.existing, e.toWrite])).toEqual([
      ['ready', true, 1],
      ['nothing', true, 0],
    ]);
    await runBatch(second.filter((e) => e.status === 'ready'), commit);
    const cols = await repo.listCollections(db);
    expect(cols).toHaveLength(2);
    const eco = cols.find((c) => c.sourceFiles.includes('economie.csv'))!;
    expect((await repo.getCardsOfCollection(db, eco.collectionId)).map((c) => c.externalId).sort()).toEqual(['E1', 'E2', 'E3']);
  });
});
