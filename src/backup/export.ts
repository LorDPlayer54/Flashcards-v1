// Export JSON versionné : bibliothèque, collections, séances, paramètres, états de mémorisation et historique.
// Lot 4 : format 3 (version de l'application, schéma, somme de contrôle). La lecture et la validation des
// formats 1 à 3 sont dans archive.ts ; la restauration atomique dans restore.ts ; l'enregistrement du fichier
// (v1.3, lot C : sauvegarde unique) dans saveBackup.ts.
import { APP_VERSION } from '../appVersion';
import type { DB } from '../storage/db';
import { BACKUP_FORMAT, BACKUP_VERSION, backupChecksum, countsOf, SCHEMA_VERSION, type BackupCounts, type BackupData, type BackupFile } from './archive';

/**
 * Sauvegarde écrite par cette version : tous les champs du format 3 sont présents. v1.3 (lot C) : `label`, en tête du
 * fichier, donne la date en clair (champ ignoré à la lecture, sans effet sur la somme de contrôle).
 */
export type ExportedBackup = BackupFile & { label: string; counts: BackupCounts; checksum: string; appVersion: string; schemaVersion: number };

export { BACKUP_FORMAT, BACKUP_VERSION, type BackupFile } from './archive';

/** Lit toutes les données dans une seule transaction en lecture (instantané cohérent). */
export async function readAllData(db: DB): Promise<BackupData> {
  const tx = db.transaction(['cards', 'collections', 'sessions', 'settings', 'reviewStates', 'reviewLog'], 'readonly');
  const [cards, collections, sessions, settings, reviewStates, reviewLog] = await Promise.all([
    tx.objectStore('cards').getAll(),
    tx.objectStore('collections').getAll(),
    tx.objectStore('sessions').getAll(),
    tx.objectStore('settings').getAll(),
    tx.objectStore('reviewStates').getAll(),
    tx.objectStore('reviewLog').getAll(),
  ]);
  await tx.done;
  return { collections, cards, sessions, settings, reviewStates, reviewLog };
}

export async function buildBackup(db: DB, now: string = new Date().toISOString()): Promise<ExportedBackup> {
  const data = await readAllData(db);
  return {
    label: `Sauvegarde Flashcard du ${backupDateLabel(now)}`,
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: now,
    appVersion: APP_VERSION,
    schemaVersion: SCHEMA_VERSION,
    counts: countsOf(data),
    checksum: backupChecksum(data),
    ...data,
  };
}

/** Date lisible, en heure locale : « 7 décembre 2026 à 16:45 », « 1er décembre 2026 à 10:00 » */
export function backupDateLabel(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short' }).format(d).replace(/^1 /, '1er ');
}

/** Fichier de sauvegarde (JSON compact). */
export function backupBlob(data: unknown): Blob {
  return new Blob([JSON.stringify(data)], { type: 'application/json' });
}
