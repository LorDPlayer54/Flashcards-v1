// Schéma IndexedDB.
// v1 (lot 1)   : magasins cards, collections, sessions, settings.
// v2 (v1.1, I2) : l'index (collectionId, externalId) devient UNIQUE. La migration conserve toutes les cartes :
//                 en cas de doublon préexistant, la première carte garde son identifiant source et les suivantes
//                 le conservent dans `duplicateExternalId` (rien n'est supprimé, aucun cardId ne change).
// v3 (lot 2)  : ajout des magasins « reviewStates » (état de mémorisation par carte) et « reviewLog » (historique).
//                 Migration purement additive : aucune donnée existante n'est lue, modifiée ou supprimée.
// v4 (v1.3, lot A) : historique par notion. Index « byUnit » (notion de la carte, champ `unit`) et « byMode » (seules
//                 les lignes de test libre portent `mode`, l'index ne contient donc qu'elles). Les lignes existantes
//                 reçoivent la notion actuelle de leur carte (rattachement) ; celles des cartes supprimées restent
//                 sans notion. Migration additive : un champ ajouté, rien n'est supprimé ni modifié d'autre.
// v5 (v1.3, lot C) : magasin « device » : informations propres à cet appareil, jamais sauvegardées ni restaurées
//                 (emplacement du fichier de sauvegarde choisi dans Chrome). Migration additive : un magasin vide.
import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction, type StoreNames } from 'idb';
import type { Card, Collection, TestSession } from '../domain/types';
import type { ReviewLogEntry, ReviewState } from '../review/schedule';
import { legacyResets } from '../review/acceleration';

export interface SettingRecord {
  key: string;
  value: unknown;
}

export interface FlashcardsDB extends DBSchema {
  cards: {
    key: string;
    value: Card;
    indexes: {
      byCollection: string;
      byCollectionExternal: [string, string];
      byMatiere: string;
      byPath: string;
    };
  };
  collections: { key: string; value: Collection };
  sessions: { key: string; value: TestSession; indexes: { byStatus: string } };
  settings: { key: string; value: SettingRecord };
  reviewStates: { key: string; value: ReviewState; indexes: { byDue: string } };
  reviewLog: { key: string; value: ReviewLogEntry; indexes: { byCard: string; bySession: string; byDay: string; byUnit: string; byMode: string } };
  /** v5 : propre à l'appareil (clés hors ligne), hors sauvegarde */
  device: { key: string; value: unknown };
}

export const DB_NAME = 'flashcards-ena';
export const DB_VERSION = 5;
export const MIGRATION_NOTE_KEY = 'migrationNotes';

export type DB = IDBPDatabase<FlashcardsDB>;
type UpgradeTx = IDBPTransaction<FlashcardsDB, StoreNames<FlashcardsDB>[], 'versionchange'>;

export interface MigrationNote {
  at: string;
  version: number;
  message: string;
  cardIds: string[];
}

/** Migration v1 → v2 : neutralise les doublons (collectionId, externalId) puis crée l'index unique. */
async function migrateToV2(tx: UpgradeTx): Promise<void> {
  const store = tx.objectStore('cards');
  const seen = new Set<string>();
  const neutralised: string[] = [];
  // Parcours par date de création : la carte la plus ancienne garde son identifiant source
  const all = await store.getAll();
  all.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.sourceRow - b.sourceRow));
  for (const card of all) {
    if (!card.externalId) continue;
    const key = `${card.collectionId}\u001f${card.externalId}`;
    if (!seen.has(key)) {
      seen.add(key);
      continue;
    }
    const { externalId, ...rest } = card;
    await store.put({ ...rest, duplicateExternalId: externalId });
    neutralised.push(card.cardId);
  }
  store.deleteIndex('byCollectionExternal');
  store.createIndex('byCollectionExternal', ['collectionId', 'externalId'], { unique: true });
  if (neutralised.length > 0) {
    const note: MigrationNote = {
      at: new Date().toISOString(),
      version: 2,
      message: `${neutralised.length} carte(s) en double sur le même identifiant source ont été conservées sans cet identifiant (champ duplicateExternalId).`,
      cardIds: neutralised,
    };
    await tx.objectStore('settings').put({ key: MIGRATION_NOTE_KEY, value: [note] });
  }
}

/**
 * Migration v3 → v4 : index de l'historique par notion (`byUnit`) et par mode (`byMode`). L'historique existant n'est
 * pas réécrit (quelques secondes pour 20 000 évaluations) : ses lignes reçoivent leur notion quand leur carte quitte
 * sa notion (repo.settleUnits) ; d'ici là, elles comptent par l'historique de leur carte. Seules les cartes
 * réinitialisées avant la v1.3 sont marquées (voir legacyResets).
 */
async function migrateToV4(tx: UpgradeTx): Promise<void> {
  const log = tx.objectStore('reviewLog');
  log.createIndex('byUnit', 'unit');
  log.createIndex('byMode', 'mode');
  const cardStore = tx.objectStore('cards');
  const [cards, stateKeys] = await Promise.all([cardStore.getAll(), tx.objectStore('reviewStates').getAllKeys()]);
  const withState = new Set(stateKeys);
  const stateless = cards.filter((c) => !withState.has(c.cardId));
  const entries = (await Promise.all(stateless.map((c) => log.index('byCard').getAll(c.cardId)))).flat();
  const reset = legacyResets(stateless, () => false, entries, new Date().toISOString());
  await Promise.all(stateless.filter((c) => reset.has(c.cardId)).map((c) => cardStore.put({ ...c, historyFrom: reset.get(c.cardId)! })));
}

export function openFlashcardsDb(name: string = DB_NAME): Promise<DB> {
  return openDB<FlashcardsDB>(name, DB_VERSION, {
    async upgrade(db, oldVersion, _newVersion, tx) {
      if (oldVersion < 1) {
        // Base neuve : schéma v1 directement avec l'index unique de la v2
        const cards = db.createObjectStore('cards', { keyPath: 'cardId' });
        cards.createIndex('byCollection', 'collectionId');
        // Unicité du couple (collection, ID source). Les cartes sans externalId ne figurent pas dans l'index.
        cards.createIndex('byCollectionExternal', ['collectionId', 'externalId'], { unique: true });
        cards.createIndex('byMatiere', 'matiere');
        cards.createIndex('byPath', 'pathKey');
        db.createObjectStore('collections', { keyPath: 'collectionId' });
        const sessions = db.createObjectStore('sessions', { keyPath: 'sessionId' });
        sessions.createIndex('byStatus', 'status');
        db.createObjectStore('settings', { keyPath: 'key' });
      } else if (oldVersion < 2) {
        await migrateToV2(tx);
      }
      if (oldVersion < 3) {
        const states = db.createObjectStore('reviewStates', { keyPath: 'cardId' });
        states.createIndex('byDue', 'dueDay');
        const log = db.createObjectStore('reviewLog', { keyPath: 'logId' });
        log.createIndex('byCard', 'cardId');
        log.createIndex('bySession', 'sessionId');
        log.createIndex('byDay', 'day');
      }
      if (oldVersion < 4) await migrateToV4(tx);
      if (oldVersion < 5) db.createObjectStore('device');
    },
    // Si un autre onglet ouvre une version plus récente, on libère la base pour ne pas bloquer la mise à jour.
    blocking(_currentVersion, _blockedVersion, event) {
      (event.target as IDBDatabase).close();
    },
  });
}

/** v5 : valeur propre à cet appareil (jamais incluse dans une sauvegarde) */
export async function getDeviceValue<T>(db: DB, key: string): Promise<T | undefined> {
  return (await db.get('device', key)) as T | undefined;
}

export async function setDeviceValue(db: DB, key: string, value: unknown): Promise<void> {
  await db.put('device', value, key);
}

export async function deleteDeviceValue(db: DB, key: string): Promise<void> {
  await db.delete('device', key);
}
