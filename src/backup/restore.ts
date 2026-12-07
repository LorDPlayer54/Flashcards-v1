// Lot 4 : restauration complète d'une sauvegarde VALIDÉE (voir archive.ts), en UNE transaction :
// toutes les données actuelles sont remplacées, ou rien ne l'est. Après les écritures, les nombres d'éléments sont
// recomptés dans la même transaction ; s'ils diffèrent de la sauvegarde, la transaction est annulée.
import type { IDBPTransaction } from 'idb';
import type { DB, FlashcardsDB } from '../storage/db';
import { legacyResets, sameQuestion } from '../review/acceleration';
import { countsOf, type BackupCounts, type BackupData } from './archive';

const STORES = ['collections', 'cards', 'sessions', 'settings', 'reviewStates', 'reviewLog'] as const;

export class RestoreVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RestoreVerificationError';
  }
}

/** Points d'injection réservés aux tests (simulation d'une écriture incomplète avant la vérification) */
export interface RestoreTestHooks {
  afterWrite?: (tx: IDBPTransaction<FlashcardsDB, (typeof STORES)[number][], 'readwrite'>) => Promise<unknown>;
}

export async function restoreBackup(db: DB, data: BackupData, hooks: RestoreTestHooks = {}): Promise<BackupCounts> {
  const expected = countsOf(data);
  const tx = db.transaction([...STORES], 'readwrite');
  // Une écriture refusée rejette sa promesse ET annule la transaction : on observe toutes les promesses
  const ops: Promise<unknown>[] = [];
  const watch = <T>(p: Promise<T>) => {
    ops.push(p);
    p.catch(() => undefined);
    return p;
  };
  try {
    for (const s of STORES) watch(tx.objectStore(s).clear());
    for (const c of data.collections) watch(tx.objectStore('collections').add(c));
    // v1.3 (I4) : progression réinitialisée avant la v1.3 = nouvelle question (même règle que la migration v4)
    const withState = new Set(data.reviewStates.map((st) => st.cardId));
    const reset = legacyResets(data.cards, (id) => withState.has(id), data.reviewLog, new Date().toISOString());
    for (const c of data.cards) {
      const historyFrom = reset.get(c.cardId);
      watch(tx.objectStore('cards').add(historyFrom ? { ...c, historyFrom } : c));
    }
    for (const s of data.sessions) watch(tx.objectStore('sessions').add(s));
    for (const r of data.settings) watch(tx.objectStore('settings').add(r));
    for (const st of data.reviewStates) watch(tx.objectStore('reviewStates').add(st));
    // v1.3 : historique par notion. Une sauvegarde antérieure n'a pas de notion dans son historique : chaque ligne
    // reçoit la notion actuelle de sa carte (même règle que la migration v4) ; celles des cartes absentes, ou dont la
    // progression a été réinitialisée avant la v1.3, restent sans.
    // v1.3 (lot C) : même règle que le rattachement en cours d'usage (settleUnits) : seules les évaluations de la
    // question actuelle de la carte reçoivent sa notion. Une progression réinitialisée avant la v1.3 reste ainsi sans
    // notion après une nouvelle sauvegarde et restauration (auparavant, elle en recevait une à la deuxième).
    const current = new Map(data.cards.map((c) => [c.cardId, { pathKey: c.pathKey, historyFrom: reset.get(c.cardId) ?? c.historyFrom }]));
    for (const l of data.reviewLog) {
      const c = l.unit === undefined ? current.get(l.cardId) : undefined;
      const unit = c && sameQuestion(l, c.historyFrom) ? c.pathKey : undefined;
      watch(tx.objectStore('reviewLog').add(unit !== undefined ? { ...l, unit } : l));
    }
    await Promise.all(ops);
    if (hooks.afterWrite) await hooks.afterWrite(tx);
    // Vérification dans la transaction, avant validation
    const actual = Object.fromEntries(await Promise.all(STORES.map(async (s) => [s, await tx.objectStore(s).count()] as const))) as BackupCounts;
    const wrong = STORES.filter((s) => actual[s] !== expected[s]);
    if (wrong.length) throw new RestoreVerificationError(`Vérification échouée (${wrong.join(', ')}) : restauration annulée.`);
    await tx.done;
    return actual;
  } catch (err) {
    tx.done.catch(() => undefined);
    try {
      tx.abort();
    } catch {
      // transaction déjà terminée ou annulée
    }
    throw err;
  }
}
