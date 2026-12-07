// v1.3 (lot C) : sauvegarde unique. Un seul fichier, toujours au même nom, remplacé à chaque sauvegarde.
//
// Enregistrement, selon ce que permet le navigateur :
//  - Chrome (ordinateur et Android) : l'emplacement est choisi une fois ; les sauvegardes suivantes remplacent
//    directement ce fichier (accès conservé dans le magasin « device », propre à l'appareil) ;
//  - iPhone et iPad : feuille de partage du système (« Enregistrer dans Fichiers », qui propose de remplacer l'ancienne) ;
//  - autres navigateurs : téléchargement classique sous le même nom.
// Secours : si l'accès au fichier choisi n'est plus accordé ou si le fichier a disparu, l'emplacement est redemandé ;
// si c'est impossible, la sauvegarde est téléchargée.
// Comparaison avec la sauvegarde précédente : contenu du fichier déjà choisi (Chrome), sinon dernière sauvegarde notée
// sur l'appareil. La fenêtre « Enregistrer sous » de Chrome vidant le fichier existant dès qu'il est choisi, la
// comparaison et l'éventuelle confirmation ont lieu avant son ouverture.
//
// Règles :
//  - une sauvegarde n'est annoncée comme réussie que si son enregistrement est confirmé : écriture terminée et taille
//    relue (Chrome) ou partage confirmé par le système (iPhone). Un téléchargement est annoncé comme lancé, sans plus ;
//  - une seule confirmation possible : quand la nouvelle sauvegarde contient sensiblement moins de cartes ou
//    d'historique que la précédente (REDUCTION_RULE), avant de la remplacer ;
//  - aucun réglage technique : ni nom de fichier, ni format, ni choix de méthode.
import type { DB } from '../storage/db';
import { deleteDeviceValue, getDeviceValue, setDeviceValue } from '../storage/db';
import { getSetting, LAST_BACKUP_KEY, setSetting } from '../storage/repo';
import { BACKUP_FORMAT, type BackupData } from './archive';
import { backupBlob, buildBackup, type ExportedBackup } from './export';

/** Nom du fichier de sauvegarde, toujours le même */
export const BACKUP_FILE_NAME = 'flashcards-sauvegarde.json';
/** Copie des données actuelles avant une restauration : fichier distinct, pour ne jamais écraser la sauvegarde restaurée */
export const SAFETY_FILE_NAME = 'flashcards-avant-restauration.json';
/** Réglage : dernière sauvegarde (date, méthode, confirmation, contenu) */
export const LAST_BACKUP_INFO_KEY = 'lastBackup';
/** Magasin « device » : fichier de sauvegarde choisi dans Chrome */
export const BACKUP_HANDLE_KEY = 'backupFile';
/** Contenu sensiblement réduit : au moins 10 % et au moins 10 cartes (ou lignes d'historique) de moins */
export const REDUCTION_RULE = { ratio: 0.9, minDrop: 10 } as const;
/** iPhone : au-delà, le partage est considéré comme non confirmé (le système ne répond pas toujours) */
export const SHARE_WAIT_MS = 120_000;

export type SaveMethod = 'file' | 'share' | 'download';

export interface Amounts {
  cards: number;
  reviewLog: number;
}

export interface LastBackup extends Amounts {
  at: string;
  how?: SaveMethod;
  /** Enregistrement confirmé (écriture relue ou partage confirmé) ; false : téléchargement ou partage sans réponse */
  confirmed: boolean;
}

/** Sous-ensemble de FileSystemFileHandle utilisé ici */
export interface FileHandleLike {
  name: string;
  getFile(): Promise<Blob>;
  createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void>; abort?(reason?: unknown): Promise<void> }>;
  queryPermission?(d: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission?(d: { mode: 'readwrite' }): Promise<PermissionState>;
}

/** Capacités du navigateur (injectées dans les tests) */
export interface SaveEnv {
  /** Chrome : choix de l'emplacement (showSaveFilePicker) */
  pickFile?: (suggestedName: string) => Promise<FileHandleLike>;
  /** iPhone et iPad : feuille de partage avec le fichier */
  shareFile?: (file: File) => Promise<void>;
  download: (blob: Blob, name: string) => void;
  shareWaitMs?: number;
}

export interface Prepared {
  purpose: 'main' | 'copy';
  method: SaveMethod;
  handle?: FileHandleLike;
  /** Fichier déjà connu (accès conservé) */
  remembered: boolean;
  backup: ExportedBackup;
  blob: Blob;
  name: string;
  /** Sauvegarde remplacée (contenu lu dans le fichier, sinon dernière sauvegarde connue) */
  previous?: Amounts & { at?: string };
  /** Raison d'un secours, annoncée avec le résultat */
  fallback?: string;
  /** Choix d'emplacement (Chrome) ou partage (iPhone) déjà retenté après un nouveau toucher */
  retried?: boolean;
}

export type SaveOutcome =
  | { status: 'saved'; how: 'file' | 'share'; at: string; name: string; counts: Amounts; fallback?: string }
  | { status: 'downloaded'; at: string; name: string; counts: Amounts; fallback?: string }
  | { status: 'unconfirmed'; at: string; name: string; counts: Amounts }
  | { status: 'cancelled' }
  | { status: 'confirm'; prepared: Prepared }
  | { status: 'tap'; prepared: Prepared }
  | { status: 'failed'; message: string };

const errName = (e: unknown) => (e as { name?: string } | null)?.name ?? '';
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const amountsOf = (b: ExportedBackup): Amounts => ({ cards: b.counts.cards, reviewLog: b.counts.reviewLog });

/** Nouvelle sauvegarde sensiblement plus petite que la précédente (cartes ou historique) */
export function isReduced(previous: Amounts, next: Amounts): boolean {
  const drop = (a: number, b: number) => a - b >= REDUCTION_RULE.minDrop && b < a * REDUCTION_RULE.ratio;
  return drop(previous.cards, next.cards) || drop(previous.reviewLog, next.reviewLog);
}

/** Contenu d'un fichier de sauvegarde existant (formats 1 à 3), sans validation complète ; undefined sinon. */
export function amountsOfText(text: string): (Amounts & { at?: string }) | undefined {
  try {
    const raw = JSON.parse(text) as Partial<Record<keyof BackupData, unknown[]>> & { format?: unknown; exportedAt?: unknown; counts?: Partial<Amounts> };
    if (raw?.format !== BACKUP_FORMAT) return undefined;
    const count = (k: 'cards' | 'reviewLog') => (typeof raw.counts?.[k] === 'number' ? raw.counts[k]! : Array.isArray(raw[k]) ? raw[k]!.length : 0);
    return { cards: count('cards'), reviewLog: count('reviewLog'), at: typeof raw.exportedAt === 'string' ? raw.exportedAt : undefined };
  } catch {
    return undefined;
  }
}

async function permitted(h: FileHandleLike): Promise<boolean> {
  try {
    let p: PermissionState = h.queryPermission ? await h.queryPermission({ mode: 'readwrite' }) : 'granted';
    if (p === 'prompt' && h.requestPermission) p = await h.requestPermission({ mode: 'readwrite' });
    return p === 'granted';
  } catch {
    return false;
  }
}

/** Contenu actuel du fichier déjà choisi : null s'il est vide ou n'est pas une sauvegarde. */
async function existingContent(h: FileHandleLike): Promise<(Amounts & { at?: string }) | null> {
  const f = await h.getFile();
  if (f.size === 0) return null;
  return amountsOfText(await f.text()) ?? null;
}

type Target = { method: SaveMethod; handle?: FileHandleLike; remembered: boolean; previous?: (Amounts & { at?: string }) | null; fallback?: string };

/**
 * Où écrire. Le fichier déjà choisi est vérifié en premier, pendant le geste de l'utilisatrice (une autorisation peut
 * être demandée). Le choix d'un nouvel emplacement est reporté à l'enregistrement : la fenêtre de Chrome vide le
 * fichier existant dès qu'il est choisi, la comparaison avec la sauvegarde précédente doit donc avoir lieu avant.
 */
async function locate(db: DB, env: SaveEnv, purpose: Prepared['purpose']): Promise<Target> {
  if (env.pickFile) {
    let fallback: string | undefined;
    if (purpose === 'main') {
      const stored = await getDeviceValue<FileHandleLike>(db, BACKUP_HANDLE_KEY).catch(() => undefined);
      if (stored && typeof stored.createWritable === 'function') {
        if (await permitted(stored)) {
          try {
            return { method: 'file', handle: stored, remembered: true, previous: await existingContent(stored) };
          } catch {
            // Fichier déplacé, renommé ou supprimé : l'emplacement est redemandé
            fallback = "Le fichier de sauvegarde précédent est introuvable : l'emplacement a été redemandé.";
          }
        } else fallback = "L'accès au fichier de sauvegarde n'est plus accordé : l'emplacement a été redemandé.";
        await deleteDeviceValue(db, BACKUP_HANDLE_KEY).catch(() => undefined);
      }
    }
    return { method: 'file', remembered: false, fallback };
  }
  if (env.shareFile) return { method: 'share', remembered: false };
  return { method: 'download', remembered: false };
}

/**
 * Première étape : emplacement, contenu, comparaison avec la sauvegarde remplacée (contenu du fichier déjà choisi, sinon
 * dernière sauvegarde notée sur l'appareil). Enchaîne directement sur l'enregistrement, sauf si le contenu est
 * sensiblement réduit (confirmation demandée avant toute écriture et avant le choix d'un emplacement).
 */
export async function startSave(db: DB, env: SaveEnv, purpose: Prepared['purpose'] = 'main', now?: string): Promise<SaveOutcome> {
  try {
    const target = await locate(db, env, purpose);
    const backup = await buildBackup(db, now);
    let previous = target.previous ?? undefined;
    // Fichier déjà choisi lisible : il fait foi (vide ou autre fichier : rien à comparer). Sinon : dernière sauvegarde connue.
    if (purpose === 'main' && target.previous === undefined) {
      const last = await getSetting<LastBackup | null>(db, LAST_BACKUP_INFO_KEY, null).catch(() => null);
      if (last && typeof last.cards === 'number') previous = { at: last.at, cards: last.cards, reviewLog: last.reviewLog ?? 0 };
    }
    const prepared: Prepared = {
      purpose,
      method: target.method,
      handle: target.handle,
      remembered: target.remembered,
      backup,
      blob: backupBlob(backup),
      name: purpose === 'main' ? BACKUP_FILE_NAME : SAFETY_FILE_NAME,
      previous: purpose === 'main' ? previous : undefined,
      fallback: target.fallback,
    };
    if (prepared.previous && isReduced(prepared.previous, amountsOf(backup))) return { status: 'confirm', prepared };
    return await finishSave(db, env, prepared);
  } catch (e) {
    return { status: 'failed', message: errText(e) };
  }
}

async function writeVerified(h: FileHandleLike, blob: Blob): Promise<void> {
  const w = await h.createWritable();
  try {
    await w.write(blob);
    await w.close();
  } catch (e) {
    await w.abort?.(e).catch(() => undefined);
    throw e;
  }
  // Relecture : la taille du fichier enregistré doit être celle de la sauvegarde
  const size = (await h.getFile()).size;
  if (size !== blob.size) throw new Error(`fichier enregistré incomplet (${size} octets sur ${blob.size})`);
}

async function remember(db: DB, p: Prepared, how: SaveMethod, confirmed: boolean): Promise<void> {
  if (p.purpose !== 'main') return;
  const info: LastBackup = { at: p.backup.exportedAt, how, confirmed, ...amountsOf(p.backup) };
  // La sauvegarde est faite même si ce rappel ne peut pas être noté
  await setSetting(db, LAST_BACKUP_INFO_KEY, info).catch(() => undefined);
  await setSetting(db, LAST_BACKUP_KEY, info.at).catch(() => undefined);
}

/** Téléchargement dans le dossier du navigateur, quand aucun choix d'emplacement n'est possible. Jamais présenté comme confirmé. */
async function downloadPrepared(db: DB, env: SaveEnv, p: Prepared): Promise<SaveOutcome> {
  try {
    env.download(p.blob, p.name);
    await remember(db, p, 'download', false);
    return { status: 'downloaded', at: p.backup.exportedAt, name: p.name, counts: amountsOf(p.backup) };
  } catch (e) {
    return { status: 'failed', message: errText(e) };
  }
}

/** Seconde étape : enregistrement (après confirmation éventuelle). */
export async function finishSave(db: DB, env: SaveEnv, prepared: Prepared): Promise<SaveOutcome> {
  let p = prepared;
  try {
    if (p.method === 'file' && !p.handle && env.pickFile) {
      try {
        p = { ...p, handle: await env.pickFile(p.name) };
      } catch (e) {
        if (errName(e) === 'AbortError') return { status: 'cancelled' };
        // Geste expiré (préparation trop longue) : un nouveau toucher suffit, une seule fois ; sinon téléchargement
        if ((errName(e) === 'SecurityError' || errName(e) === 'NotAllowedError') && !p.retried) return { status: 'tap', prepared: { ...p, retried: true } };
        return await downloadPrepared(db, env, p);
      }
    }
    if (p.method === 'file' && p.handle) {
      try {
        await writeVerified(p.handle, p.blob);
      } catch (e) {
        if (p.remembered) await deleteDeviceValue(db, BACKUP_HANDLE_KEY).catch(() => undefined);
        // Le fichier choisi est oublié : un nouveau toucher redemande l'emplacement (aucun téléchargement imposé)
        return {
          status: 'tap',
          prepared: { ...p, handle: undefined, remembered: false, retried: false },
        };
      }
      if (p.purpose === 'main' && !p.remembered) await setDeviceValue(db, BACKUP_HANDLE_KEY, p.handle).catch(() => undefined);
      await remember(db, p, 'file', true);
      return { status: 'saved', how: 'file', at: p.backup.exportedAt, name: p.handle.name, counts: amountsOf(p.backup), fallback: p.fallback };
    }
    if (p.method === 'share' && env.shareFile) {
      const file = new File([p.blob], p.name, { type: 'application/json' });
      let timer: ReturnType<typeof setTimeout> | undefined;
      const wait = new Promise<'timeout'>((resolve) => {
        timer = setTimeout(() => resolve('timeout'), env.shareWaitMs ?? SHARE_WAIT_MS);
      });
      let result: void | 'timeout';
      try {
        result = await Promise.race([env.shareFile(file), wait]);
      } catch (e) {
        if (errName(e) === 'AbortError') return { status: 'cancelled' };
        // Partage refusé hors d'un geste (préparation trop longue) : un nouveau toucher suffit, une seule fois
        if (errName(e) === 'NotAllowedError' && !p.retried) return { status: 'tap', prepared: { ...p, retried: true } };
        return await downloadPrepared(db, env, p);
      } finally {
        clearTimeout(timer);
      }
      if (result === 'timeout') {
        await remember(db, p, 'share', false);
        return { status: 'unconfirmed', at: p.backup.exportedAt, name: p.name, counts: amountsOf(p.backup) };
      }
      await remember(db, p, 'share', true);
      return { status: 'saved', how: 'share', at: p.backup.exportedAt, name: p.name, counts: amountsOf(p.backup), fallback: p.fallback };
    }
    // Aucun moyen de choisir l'emplacement : téléchargement
    return await downloadPrepared(db, env, p);
  } catch (e) {
    return { status: 'failed', message: errText(e) };
  }
}

/** Retours d'essai du 7 décembre 2026 : oublie le fichier choisi (Chrome) ; la prochaine sauvegarde redemande l'emplacement. */
export async function forgetBackupLocation(db: DB): Promise<void> {
  await deleteDeviceValue(db, BACKUP_HANDLE_KEY);
}

/** Fichier déjà choisi sur cet appareil (Chrome), pour proposer « Changer l'emplacement ». */
export async function rememberedBackupFile(db: DB): Promise<string | null> {
  const h = await getDeviceValue<FileHandleLike>(db, BACKUP_HANDLE_KEY).catch(() => undefined);
  return h && typeof h.name === 'string' ? h.name : null;
}

/** Dernière sauvegarde de cet appareil : date et, depuis la v1.3, confirmation de l'enregistrement. */
export async function lastBackupOf(db: DB): Promise<{ at: string; confirmed: boolean } | null> {
  const [info, at] = await Promise.all([
    getSetting<LastBackup | null>(db, LAST_BACKUP_INFO_KEY, null).catch(() => null),
    getSetting<string | null>(db, LAST_BACKUP_KEY, null).catch(() => null),
  ]);
  if (info && typeof info.at === 'string' && (!at || info.at >= at)) return { at: info.at, confirmed: info.confirmed !== false };
  return at ? { at, confirmed: true } : null;
}

/**
 * v1.3 (lot D) : seule une écriture directe vérifiée (Chrome) garantit que le fichier est conservé. Un partage confirmé
 * dit seulement que le fichier a été transmis : avant une restauration, la case « J'ai vérifié… » reste demandée.
 */
export function isVerifiedWrite(o: SaveOutcome): boolean {
  return o.status === 'saved' && o.how === 'file';
}

/** Rappel de l'accueil : seuil en jours depuis la dernière sauvegarde */
export const REMINDER_DAYS = 7;

/**
 * v1.3 (lot D) : texte du rappel de sauvegarde de l'accueil, ou null s'il n'y a rien à rappeler. Un seul rappel, au même
 * rythme qu'avant (aucune sauvegarde, ou plus de 7 jours) ; il distingue une sauvegarde confirmée d'une tentative dont
 * l'enregistrement n'a pas été confirmé (téléchargement, partage sans réponse).
 */
export function backupReminder(last: { at: string; confirmed: boolean } | null, now: Date = new Date()): string | null {
  if (!last) return 'Aucune sauvegarde de vos données sur cet appareil.';
  const days = Math.floor((now.getTime() - Date.parse(last.at)) / 86_400_000);
  if (!(days > REMINDER_DAYS)) return null;
  return `Dernière sauvegarde il y a ${days} jours.`;
}

/** Après une restauration : la sauvegarde restaurée devient la dernière sauvegarde connue (date et contenu). */
export function withRestoredBackupInfo(data: BackupData, exportedAt: string): BackupData {
  const info: LastBackup = { at: exportedAt, confirmed: true, cards: data.cards.length, reviewLog: data.reviewLog.length };
  return { ...data, settings: [...data.settings.filter((s) => s.key !== LAST_BACKUP_INFO_KEY), { key: LAST_BACKUP_INFO_KEY, value: info }] };
}

/** Capacités réelles du navigateur. */
export function browserSaveEnv(): SaveEnv {
  const w = window as Window & { showSaveFilePicker?: (o: unknown) => Promise<FileHandleLike> };
  let topLevel = true;
  try {
    topLevel = window.self === window.top;
  } catch {
    topLevel = false;
  }
  const env: SaveEnv = { download: downloadBlob };
  if (typeof w.showSaveFilePicker === 'function' && window.isSecureContext && topLevel) {
    const picker = w.showSaveFilePicker.bind(window);
    env.pickFile = (suggestedName) =>
      picker({ suggestedName, id: 'flashcards-sauvegarde', startIn: 'documents', types: [{ description: 'Sauvegarde Flashcard', accept: { 'application/json': ['.json'] } }] });
  } else if (isAppleMobile()) {
    const nav = navigator as Navigator & { canShare?: (d: { files: File[] }) => boolean };
    const probe = new File(['{}'], BACKUP_FILE_NAME, { type: 'application/json' });
    if (typeof nav.share === 'function' && nav.canShare?.({ files: [probe] })) env.shareFile = (file) => nav.share({ files: [file] });
  }
  return env;
}

/** iPhone, iPod et iPad (iPadOS se présente comme un Mac à écran tactile) */
export function isAppleMobile(ua: string = navigator.userAgent, platform: string = navigator.platform, touch: number = navigator.maxTouchPoints): boolean {
  return /iPad|iPhone|iPod/.test(ua) || (platform === 'MacIntel' && touch > 1);
}

/** Téléchargement classique (aucune confirmation possible). */
export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
