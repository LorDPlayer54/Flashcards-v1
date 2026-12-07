// v1.3 (lot C, décembre 2026) : sauvegarde unique. Enregistrement selon le navigateur (Chrome : fichier choisi une fois
// puis remplacé ; iPhone : feuille de partage ; ailleurs : téléchargement), secours, échecs jamais annoncés comme des
// réussites, confirmation seulement si le contenu diminue sensiblement ; fidélité d'une sauvegarde puis restauration
// (données des lots A et B) ; compatibilité avec les sauvegardes des versions précédentes.
//
// Les capacités du navigateur sont simulées (fichier choisi, partage, téléchargement). Les objets « fichier » de Chrome
// ne survivant pas à la copie de fake-indexeddb, le magasin « device » est remplacé ici par une table en mémoire ; sa
// persistance réelle est vérifiée à part (même fichier, plus bas) et dans Chrome (docs/e2e/lotC-sauvegarde.mjs).
import 'fake-indexeddb/auto';
import { existsSync, readdirSync, readFileSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { Card, TestSession } from '../domain/types';
import { buildCards } from '../imports/buildCards';
import * as repo from '../storage/repo';
import { openFlashcardsDb, type DB } from '../storage/db';
import { ROOT_ID } from '../taxonomy/tree';
import { advance, createSession, recordAnswer, selfEvaluate } from '../tests/session';
import { SessionController } from '../tests/sessionController';
import { ACCEL_OUTCOMES_KEY, levelAllowed, notionEvidence, parseSamples, sameQuestion } from '../review/acceleration';
import { planDay } from '../review/queue';
import { addDays, type Rating, type ReviewState } from '../review/schedule';
import { STUDIED_KEY } from '../program/studied';
import { BACKUP_FORMAT, parseBackup, withBackupMark, type BackupData } from './archive';
import { readAllData } from './export';
import { restoreBackup } from './restore';
import {
  amountsOfText,
  backupReminder,
  BACKUP_FILE_NAME,
  BACKUP_HANDLE_KEY,
  finishSave,
  isAppleMobile,
  isReduced,
  isVerifiedWrite,
  LAST_BACKUP_INFO_KEY,
  lastBackupOf,
  SAFETY_FILE_NAME,
  startSave,
  withRestoredBackupInfo,
  type FileHandleLike,
  type SaveEnv,
  type SaveOutcome,
} from './saveBackup';
import { SAUVEGARDE_120 } from './fixtures/sauvegarde-1.2.0-fictive';

const device = vi.hoisted(() => new WeakMap<object, Map<string, unknown>>());
vi.mock('../storage/db', async (importOriginal) => {
  const m = await importOriginal<typeof import('../storage/db')>();
  const of = (db: object) => {
    let s = device.get(db);
    if (!s) device.set(db, (s = new Map()));
    return s;
  };
  return {
    ...m,
    getDeviceValue: async (db: object, k: string) => of(db).get(k),
    setDeviceValue: async (db: object, k: string, v: unknown) => void of(db).set(k, v),
    deleteDeviceValue: async (db: object, k: string) => void of(db).delete(k),
  };
});

const D = '2026-12-10';
const at = (day: string, hh = '10') => `${day}T${hh}:00:00.000Z`;
const CFG = { count: null, format: 'all', order: 'library' } as const;
const M = { externalId: 0, matiere: 1, theme: 2, notion: 3, question: 4, reponse: 5 } as const;
const dom = (name: string, message = name) => Object.assign(new Error(message), { name });

let n = 0;
async function library(rows: string[][]) {
  const db = await openFlashcardsDb(`lotC-${++n}`);
  const out = await repo.commitImport(db, { kind: 'new', name: 'Lib' }, 'lib.csv', buildCards(rows, M, {}).drafts, at(addDays(D, -200)));
  const card = async (ext: string) => (await repo.getCardsOfCollection(db, out.collectionId)).find((c) => c.externalId === ext)!;
  return { db, collectionId: out.collectionId, card };
}
const rowsOf = (k: number, prefix = 'K') =>
  Array.from({ length: k }, (_, i) => [`${prefix}${i}`, 'Économie', 'Monnaie', `Notion ${i % 3}`, `Question fictive ${prefix}${i} ?`, `Réponse ${i}`]);

// ---------- Navigateur simulé ----------

class FakeHandle implements FileHandleLike {
  content: Blob;
  perm: PermissionState = 'granted';
  answer: PermissionState = 'granted';
  gone = false;
  failCreate?: Error;
  failWrite?: Error;
  failClose?: Error;
  truncate = false;
  writes = 0;
  aborted = 0;
  constructor(
    public name = BACKUP_FILE_NAME,
    text = '',
  ) {
    this.content = new Blob([text]);
  }
  async getFile() {
    if (this.gone) throw dom('NotFoundError');
    return this.content;
  }
  async createWritable() {
    if (this.gone) throw dom('NotFoundError');
    if (this.failCreate) throw this.failCreate;
    let next: Blob | null = null;
    return {
      write: async (d: Blob) => {
        if (this.failWrite) throw this.failWrite;
        next = d;
      },
      close: async () => {
        if (this.failClose) throw this.failClose;
        this.content = this.truncate ? next!.slice(0, 10) : next!;
        this.writes++;
      },
      abort: async () => void this.aborted++,
    };
  }
  async queryPermission() {
    return this.perm;
  }
  async requestPermission() {
    return (this.perm = this.answer);
  }
}

function chrome(...handles: (FakeHandle | Error)[]) {
  const picked: string[] = [];
  const downloads: { name: string; blob: Blob }[] = [];
  const env: SaveEnv = {
    pickFile: async (name) => {
      picked.push(name);
      const h = handles.shift();
      if (!h) throw new Error('aucun fichier prévu');
      if (h instanceof Error) throw h;
      // Comme Chrome (spécification, étape 7) : un fichier existant choisi est vidé avant d'être rendu
      h.content = new Blob([]);
      return h;
    },
    download: (blob, name) => void downloads.push({ name, blob }),
  };
  return { env, picked, downloads };
}

function iphone(share: (f: File) => Promise<void>, shareWaitMs?: number) {
  const shared: File[] = [];
  const downloads: { name: string; blob: Blob }[] = [];
  const env: SaveEnv = {
    shareFile: (f) => {
      shared.push(f);
      return share(f);
    },
    download: (blob, name) => void downloads.push({ name, blob }),
    shareWaitMs,
  };
  return { env, shared, downloads };
}

function other() {
  const downloads: { name: string; blob: Blob }[] = [];
  return { env: { download: (blob: Blob, name: string) => void downloads.push({ name, blob }) } as SaveEnv, downloads };
}

const parsed = async (b: Blob) => {
  const p = parseBackup(await b.text());
  if (!p.ok) throw new Error(p.errors.join(' '));
  return p;
};
const lastInfo = (db: DB) => repo.getSetting<Record<string, unknown> | null>(db, LAST_BACKUP_INFO_KEY, null);

// ---------- Chrome ----------

describe('Chrome (ordinateur et Android) : emplacement choisi une fois, fichier remplacé ensuite', () => {
  it('première sauvegarde : emplacement demandé, fichier écrit puis relu ; date dans le fichier et dans l’application', async () => {
    const { db } = await library(rowsOf(12));
    const h = new FakeHandle();
    const c = chrome(h);
    const r = await startSave(db, c.env, 'main', at(D, '16'));
    expect(r).toMatchObject({ status: 'saved', how: 'file', at: at(D, '16'), name: BACKUP_FILE_NAME, counts: { cards: 12, reviewLog: 0 } });
    expect(c.picked).toEqual([BACKUP_FILE_NAME]);
    const text = await h.content.text();
    // Date en clair au début du fichier, puis le format habituel
    expect(text.startsWith('{"label":"Sauvegarde Flashcard du 10 décembre 2026 à')).toBe(true);
    expect(text.slice(0, 200)).toContain(`"format":"${BACKUP_FORMAT}"`);
    expect((await parsed(h.content)).summary).toMatchObject({ exportedAt: at(D, '16'), counts: { cards: 12 } });
    expect(await lastBackupOf(db)).toEqual({ at: at(D, '16'), confirmed: true });
    expect(await repo.getSetting(db, repo.LAST_BACKUP_KEY, null)).toBe(at(D, '16'));
    expect(c.downloads).toHaveLength(0);
  });

  it('sauvegardes suivantes : le même fichier est remplacé directement, sans nouvelle demande', async () => {
    const { db, card } = await library(rowsOf(12));
    const h = new FakeHandle();
    const c = chrome(h);
    await startSave(db, c.env, 'main', at(D, '16'));
    await repo.deleteCard(db, (await card('K0')).cardId);
    const r = await startSave(db, c.env, 'main', at(addDays(D, 1), '16'));
    expect(r).toMatchObject({ status: 'saved', how: 'file', counts: { cards: 11 } });
    expect(c.picked).toHaveLength(1);
    expect(h.writes).toBe(2);
    expect((await parsed(h.content)).summary).toMatchObject({ exportedAt: at(addDays(D, 1), '16'), counts: { cards: 11 } });
  });

  it('accès à redemander : accordé, écriture directe ; refusé, emplacement redemandé (fonctionnement de secours)', async () => {
    const { db } = await library(rowsOf(5));
    const h = new FakeHandle();
    const h2 = new FakeHandle('sauvegarde-ailleurs.json');
    const c = chrome(h, h2);
    await startSave(db, c.env, 'main', at(D, '09'));
    h.perm = 'prompt';
    expect(await startSave(db, c.env, 'main', at(D, '10'))).toMatchObject({ status: 'saved', how: 'file' });
    expect(c.picked).toHaveLength(1);
    h.perm = 'prompt';
    h.answer = 'denied';
    const r = await startSave(db, c.env, 'main', at(D, '11'));
    expect(r).toMatchObject({ status: 'saved', how: 'file', name: 'sauvegarde-ailleurs.json' });
    expect((r as { fallback?: string }).fallback).toMatch(/n'est plus accordé/);
    expect(c.picked).toHaveLength(2);
    expect(h.writes).toBe(2);
    expect(h2.writes).toBe(1);
    // Le nouveau fichier est retenu pour les sauvegardes suivantes
    expect(await startSave(db, c.env, 'main', at(D, '12'))).toMatchObject({ status: 'saved', name: 'sauvegarde-ailleurs.json' });
    expect(h2.writes).toBe(2);
  });

  it('fichier déplacé ou supprimé : emplacement redemandé ; choix annulé : rien n’est enregistré ni annoncé', async () => {
    const { db } = await library(rowsOf(5));
    const h = new FakeHandle();
    const c = chrome(h, dom('AbortError'));
    await startSave(db, c.env, 'main', at(D, '09'));
    h.gone = true;
    expect(await startSave(db, c.env, 'main', at(D, '10'))).toEqual({ status: 'cancelled' });
    expect(c.picked).toHaveLength(2);
    expect(c.downloads).toHaveLength(0);
    expect(await lastBackupOf(db)).toEqual({ at: at(D, '09'), confirmed: true });
  });

  it('choix de l’emplacement refusé hors d’un geste : un nouveau toucher ; refusé encore : téléchargement de secours, non confirmé', async () => {
    const { db } = await library(rowsOf(5));
    const c = chrome(dom('SecurityError'), dom('SecurityError'));
    const tap = await startSave(db, c.env, 'main', at(D, '09'));
    expect(tap.status).toBe('tap');
    expect(c.downloads).toHaveLength(0);
    const r = await finishSave(db, c.env, (tap as Extract<SaveOutcome, { status: 'tap' }>).prepared);
    expect(r).toMatchObject({ status: 'downloaded', name: BACKUP_FILE_NAME });
    expect(c.downloads.map((d) => d.name)).toEqual([BACKUP_FILE_NAME]);
    expect((await parsed(c.downloads[0]!.blob)).summary.counts.cards).toBe(5);
    expect(await lastBackupOf(db)).toEqual({ at: at(D, '09'), confirmed: false });
    // Autre erreur de la fenêtre : téléchargement directement
    const c2 = chrome(new Error('fenêtre indisponible'));
    expect(await startSave(db, c2.env, 'main', at(D, '10'))).toMatchObject({ status: 'downloaded' });
  });

  it('échecs d’écriture : jamais annoncés comme réussis ; le fichier choisi est oublié, un nouvel emplacement est demandé', async () => {
    const failures: [string, (h: FakeHandle) => void][] = [
      ['disque plein', (h) => (h.failWrite = dom('QuotaExceededError', 'espace insuffisant'))],
      ['validation refusée', (h) => (h.failClose = dom('InvalidStateError', 'écriture interrompue'))],
      ['accès retiré entre-temps', (h) => (h.failCreate = dom('NotAllowedError', 'accès refusé'))],
      ['fichier incomplet à la relecture', (h) => (h.truncate = true)],
    ];
    for (const [label, fail] of failures) {
      const { db } = await library(rowsOf(5));
      const h = new FakeHandle();
      const c = chrome(h, new FakeHandle());
      await startSave(db, c.env, 'main', at(D, '09'));
      const before = await h.content.text();
      fail(h);
      const r = await startSave(db, c.env, 'main', at(D, '10'));
      // Retours du 7 décembre 2026 : un nouveau toucher redemande l'emplacement, sans téléchargement imposé
      expect(r.status, label).toBe('tap');
      expect(await lastBackupOf(db), label).toEqual({ at: at(D, '09'), confirmed: true });
      if (!h.truncate) expect(await h.content.text(), label).toBe(before);
      expect(c.downloads, label).toHaveLength(0);
      expect(await finishSave(db, c.env, (r as Extract<SaveOutcome, { status: 'tap' }>).prepared), label).toMatchObject({ status: 'saved', how: 'file' });
      expect(c.picked, label).toHaveLength(2);
      expect(await lastBackupOf(db), label).toEqual({ at: at(D, '10'), confirmed: true });
    }
    expect(true).toBe(true);
  });

  it('échec complet (téléchargement lui aussi impossible) : échec annoncé, aucune date notée', async () => {
    const { db } = await library(rowsOf(5));
    const env: SaveEnv = {
      download: () => {
        throw new Error('téléchargement bloqué');
      },
    };
    expect(await startSave(db, env, 'main', at(D, '09'))).toEqual({ status: 'failed', message: 'téléchargement bloqué' });
    expect(await lastBackupOf(db)).toBeNull();
  });
});

// ---------- Confirmation ----------

describe('confirmation : uniquement si la nouvelle sauvegarde contient sensiblement moins de données', () => {
  it('règle : au moins 10 % et au moins 10 cartes ou lignes d’historique de moins', () => {
    expect(isReduced({ cards: 100, reviewLog: 0 }, { cards: 91, reviewLog: 0 })).toBe(false);
    expect(isReduced({ cards: 100, reviewLog: 0 }, { cards: 89, reviewLog: 0 })).toBe(true);
    expect(isReduced({ cards: 20, reviewLog: 0 }, { cards: 11, reviewLog: 0 })).toBe(false);
    expect(isReduced({ cards: 20, reviewLog: 0 }, { cards: 10, reviewLog: 0 })).toBe(true);
    expect(isReduced({ cards: 500, reviewLog: 5000 }, { cards: 500, reviewLog: 4400 })).toBe(true);
    expect(isReduced({ cards: 500, reviewLog: 5000 }, { cards: 520, reviewLog: 5100 })).toBe(false);
  });

  it('fichier précédent plus complet : confirmation demandée avant toute écriture ; confirmée, la sauvegarde le remplace', async () => {
    const { db, card } = await library(rowsOf(30));
    const h = new FakeHandle();
    const c = chrome(h);
    await startSave(db, c.env, 'main', at(D, '09'));
    for (let i = 0; i < 12; i++) await repo.deleteCard(db, (await card(`K${i}`)).cardId);
    const r = await startSave(db, c.env, 'main', at(D, '10'));
    expect(r.status).toBe('confirm');
    const p = (r as Extract<SaveOutcome, { status: 'confirm' }>).prepared;
    expect(p.previous).toMatchObject({ cards: 30, at: at(D, '09') });
    expect(p.backup.counts.cards).toBe(18);
    expect(h.writes).toBe(1);
    expect(await lastBackupOf(db)).toEqual({ at: at(D, '09'), confirmed: true });
    // Confirmée
    expect(await finishSave(db, c.env, p)).toMatchObject({ status: 'saved', counts: { cards: 18 } });
    expect((await parsed(h.content)).summary.counts.cards).toBe(18);
    // Nouvelle référence : la sauvegarde suivante passe sans confirmation
    expect(await startSave(db, c.env, 'main', at(D, '11'))).toMatchObject({ status: 'saved' });
  });

  it('nouvel emplacement à choisir : comparaison avec la dernière sauvegarde notée, avant l’ouverture de la fenêtre', async () => {
    const { db, card } = await library(rowsOf(40));
    const old = new FakeHandle();
    const c = chrome(old, new FakeHandle());
    await startSave(db, c.env, 'main', at(D, '09'));
    for (let i = 0; i < 30; i++) await repo.deleteCard(db, (await card(`K${i}`)).cardId);
    // Accès au fichier retiré : la confirmation précède le choix d'un emplacement (la fenêtre de Chrome viderait le fichier choisi)
    old.perm = 'denied';
    old.answer = 'denied';
    const r = await startSave(db, c.env, 'main', at(D, '10'));
    expect(r.status).toBe('confirm');
    expect(c.picked).toHaveLength(1);
    expect((await parsed(old.content)).summary.counts.cards).toBe(40);
    // Confirmée : l'emplacement est alors demandé
    expect(await finishSave(db, c.env, (r as Extract<SaveOutcome, { status: 'confirm' }>).prepared)).toMatchObject({ status: 'saved', counts: { cards: 10 } });
    expect(c.picked).toHaveLength(2);
  });

  it('limite : données du navigateur effacées, plus de dernière sauvegarde connue ; seule la fenêtre de Chrome protège l’ancien fichier', async () => {
    const { db } = await library(rowsOf(40));
    const old = new FakeHandle();
    await startSave(db, chrome(old).env, 'main', at(D, '09'));
    const fresh = await library(rowsOf(3, 'N'));
    const c = chrome(old);
    expect((await startSave(fresh.db, c.env, 'main', at(D, '10'))).status).toBe('saved');
    expect((await parsed(old.content)).summary.counts.cards).toBe(3);
  });

  it('fichier remplacé par un autre contenu, ou baisse faible : aucune confirmation', async () => {
    const { db, card } = await library(rowsOf(30));
    const h = new FakeHandle();
    await startSave(db, chrome(h).env, 'main', at(D, '09'));
    for (let i = 0; i < 2; i++) await repo.deleteCard(db, (await card(`K${i}`)).cardId);
    expect((await startSave(db, chrome().env, 'main', at(D, '10'))).status).toBe('saved');
    for (let i = 2; i < 20; i++) await repo.deleteCard(db, (await card(`K${i}`)).cardId);
    // Le fichier retenu ne contient plus une sauvegarde : il fait foi, rien à comparer
    h.content = new Blob(['{"notes":1}']);
    expect((await startSave(db, chrome().env, 'main', at(D, '11'))).status).toBe('saved');
    expect((await parsed(h.content)).summary.counts.cards).toBe(10);
  });

  it('iPhone et téléchargement : comparaison avec la dernière sauvegarde notée sur l’appareil', async () => {
    const { db, card } = await library(rowsOf(30));
    const ip = iphone(async () => undefined);
    await startSave(db, ip.env, 'main', at(D, '09'));
    for (let i = 0; i < 15; i++) await repo.deleteCard(db, (await card(`K${i}`)).cardId);
    const r = await startSave(db, ip.env, 'main', at(D, '10'));
    expect(r.status).toBe('confirm');
    expect(ip.shared).toHaveLength(1);
    expect(await finishSave(db, ip.env, (r as Extract<SaveOutcome, { status: 'confirm' }>).prepared)).toMatchObject({ status: 'saved', how: 'share' });
    const o = other();
    for (let i = 15; i < 25; i++) await repo.deleteCard(db, (await card(`K${i}`)).cardId);
    expect((await startSave(db, o.env, 'main', at(D, '11'))).status).toBe('confirm');
    expect(o.downloads).toHaveLength(0);
  });
});

// ---------- iPhone ----------

describe('iPhone et iPad : « Enregistrer dans Fichiers » par la feuille de partage', () => {
  it('partage confirmé par le système : sauvegarde transmise, date notée ; fichier au nom fixe', async () => {
    const { db } = await library(rowsOf(8));
    const ip = iphone(async () => undefined);
    expect(await startSave(db, ip.env, 'main', at(D, '09'))).toMatchObject({ status: 'saved', how: 'share', name: BACKUP_FILE_NAME });
    expect(ip.shared[0]).toMatchObject({ name: BACKUP_FILE_NAME, type: 'application/json' });
    expect((await parsed(ip.shared[0]!)).summary.counts.cards).toBe(8);
    expect(await lastBackupOf(db)).toEqual({ at: at(D, '09'), confirmed: true });
  });

  it('partage annulé : rien n’est noté', async () => {
    const { db } = await library(rowsOf(8));
    expect(await startSave(db, iphone(() => Promise.reject(dom('AbortError'))).env, 'main', at(D, '09'))).toEqual({ status: 'cancelled' });
    expect(await lastBackupOf(db)).toBeNull();
  });

  it('partage refusé hors d’un geste : un nouveau toucher suffit ; second refus : téléchargement', async () => {
    const { db } = await library(rowsOf(8));
    let refuse = 1;
    const ip = iphone(() => (refuse-- > 0 ? Promise.reject(dom('NotAllowedError')) : Promise.resolve()));
    const r = await startSave(db, ip.env, 'main', at(D, '09'));
    expect(r.status).toBe('tap');
    expect(await lastBackupOf(db)).toBeNull();
    expect(await finishSave(db, ip.env, (r as Extract<SaveOutcome, { status: 'tap' }>).prepared)).toMatchObject({ status: 'saved', how: 'share' });
    const ip2 = iphone(() => Promise.reject(dom('NotAllowedError')));
    const r2 = await startSave(db, ip2.env, 'main', at(D, '10'));
    expect(await finishSave(db, ip2.env, (r2 as Extract<SaveOutcome, { status: 'tap' }>).prepared)).toMatchObject({ status: 'downloaded' });
    expect(ip2.downloads).toHaveLength(1);
  });

  it('système sans réponse : enregistrement non confirmé ; autre erreur : téléchargement', async () => {
    const { db } = await library(rowsOf(8));
    expect(await startSave(db, iphone(() => new Promise(() => undefined), 20).env, 'main', at(D, '09'))).toMatchObject({ status: 'unconfirmed' });
    expect(await lastBackupOf(db)).toEqual({ at: at(D, '09'), confirmed: false });
    const ip = iphone(() => Promise.reject(dom('DataError')));
    expect(await startSave(db, ip.env, 'main', at(D, '10'))).toMatchObject({ status: 'downloaded' });
    expect(ip.downloads.map((d) => d.name)).toEqual([BACKUP_FILE_NAME]);
  });
});

describe('autres navigateurs : téléchargement classique au nom fixe', () => {
  it('téléchargement lancé, jamais présenté comme confirmé', async () => {
    const { db } = await library(rowsOf(8));
    const o = other();
    expect(await startSave(db, o.env, 'main', at(D, '09'))).toMatchObject({ status: 'downloaded', name: BACKUP_FILE_NAME, counts: { cards: 8 } });
    expect(o.downloads.map((d) => d.name)).toEqual([BACKUP_FILE_NAME]);
    expect(await lastBackupOf(db)).toEqual({ at: at(D, '09'), confirmed: false });
    expect(await lastInfo(db)).toMatchObject({ how: 'download', confirmed: false, cards: 8 });
  });
});

describe('copie des données actuelles avant une restauration', () => {
  it('fichier distinct, emplacement toujours demandé ; la sauvegarde habituelle et sa date restent intactes', async () => {
    const { db, card } = await library(rowsOf(30));
    const main = new FakeHandle();
    const copy = new FakeHandle(SAFETY_FILE_NAME);
    const c = chrome(main, copy);
    await startSave(db, c.env, 'main', at(D, '09'));
    for (let i = 0; i < 20; i++) await repo.deleteCard(db, (await card(`K${i}`)).cardId);
    const r = await startSave(db, c.env, 'copy', at(D, '10'));
    expect(r).toMatchObject({ status: 'saved', how: 'file', name: SAFETY_FILE_NAME });
    expect(c.picked).toEqual([BACKUP_FILE_NAME, SAFETY_FILE_NAME]);
    expect(main.writes).toBe(1);
    expect((await parsed(copy.content)).summary.counts.cards).toBe(10);
    expect(device.get(db)!.get(BACKUP_HANDLE_KEY)).toBe(main);
    expect(await lastBackupOf(db)).toEqual({ at: at(D, '09'), confirmed: true });
    // iPhone et téléchargement : même nom distinct
    const o = other();
    await startSave(db, o.env, 'copy', at(D, '11'));
    expect(o.downloads.map((d) => d.name)).toEqual([SAFETY_FILE_NAME]);
  });
});

describe('navigateur et fichiers existants', () => {
  it('iPhone et iPad reconnus (iPadOS se présente comme un Mac tactile)', () => {
    expect(isAppleMobile('Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15', 'iPhone', 5)).toBe(true);
    expect(isAppleMobile('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', 'MacIntel', 5)).toBe(true);
    expect(isAppleMobile('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15', 'MacIntel', 0)).toBe(false);
    expect(isAppleMobile('Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/131.0', 'Linux armv81', 5)).toBe(false);
  });

  it('contenu d’une sauvegarde existante lu pour la comparaison (formats 1 à 3) ; autre fichier ignoré', () => {
    expect(amountsOfText(JSON.stringify({ format: BACKUP_FORMAT, version: 3, exportedAt: 'x', counts: { cards: 4, reviewLog: 9 } }))).toEqual({ cards: 4, reviewLog: 9, at: 'x' });
    expect(amountsOfText(JSON.stringify({ format: BACKUP_FORMAT, version: 1, cards: [1, 2] }))).toEqual({ cards: 2, reviewLog: 0, at: undefined });
    expect(amountsOfText('{"a":1}')).toBeUndefined();
    expect(amountsOfText('{tronqué')).toBeUndefined();
  });

  it('magasin propre à l’appareil : hors sauvegarde, conservé par une restauration', async () => {
    const real = await vi.importActual<typeof import('../storage/db')>('../storage/db');
    const { db } = await library(rowsOf(3));
    await real.setDeviceValue(db, BACKUP_HANDLE_KEY, { marque: 'fichier choisi' });
    const data = await readAllData(db);
    expect(JSON.stringify(data)).not.toContain('fichier choisi');
    await restoreBackup(db, data);
    expect(await real.getDeviceValue(db, BACKUP_HANDLE_KEY)).toEqual({ marque: 'fichier choisi' });
    await real.deleteDeviceValue(db, BACKUP_HANDLE_KEY);
    expect(await real.getDeviceValue(db, BACKUP_HANDLE_KEY)).toBeUndefined();
  });
});

// ---------- Fidélité ----------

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
async function revise(db: DB, ids: string[], ratings: Rating[], today: string, stopAfter?: number) {
  const s0 = createSession({ kind: 'node', nodeId: ROOT_ID }, 'R', CFG, ids, at(today, '09'), 'revision');
  await repo.startNewSession(db, s0, at(today, '09'));
  const ctl = new SessionController(s0, (x) => repo.saveRevisionTransition(db, x, today, at(today)));
  let s = s0;
  const step = async (next: TestSession) => (s = ((await ctl.apply(next)) as { session: TestSession }).session);
  for (let i = 0; i < (stopAfter ?? ids.length); i++) await step(advance(recordAnswer(s, ids[i]!, selfEvaluate(ratings[i]!, at(today))), at(today)));
  if (stopAfter !== undefined) return;
  while (s.status === 'in_progress') await step(advance(recordAnswer(s, s.repeatIds![s.currentIndex - s.cardIds.length]!, selfEvaluate('good', at(today))), at(today)));
}
async function freeTest(db: DB, cardId: string, rating: Rating, day: string) {
  const t = createSession({ kind: 'node', nodeId: ROOT_ID }, 'Test', CFG, [cardId], at(day, '08'), 'libre');
  await repo.startNewSession(db, t, at(day, '08'));
  await repo.saveEvaluatedTransition(db, { ...advance(recordAnswer(t, cardId, selfEvaluate(rating, at(day, '08'))), at(day, '08')), revision: 1 }, day, at(day, '08'));
}
const edit = (db: DB, c: Card, over: Partial<Card>, day: string, hh = '12') =>
  repo.updateCard(db, { cardId: c.cardId, expectedUpdatedAt: c.updatedAt, content: { ...c, ...over }, now: at(day, hh), today: day });

const MARKS = new Set([repo.LAST_BACKUP_KEY, LAST_BACKUP_INFO_KEY]);
const byKey = <T>(xs: readonly T[], k: keyof T) => [...xs].sort((a, b) => String(a[k]).localeCompare(String(b[k])));
/** Contenu comparable : enregistrements triés, marques de dernière sauvegarde à part */
function comparable(d: BackupData) {
  return {
    collections: byKey(d.collections, 'collectionId'),
    cards: byKey(d.cards, 'cardId'),
    sessions: byKey(d.sessions, 'sessionId'),
    settings: byKey(
      d.settings.filter((s) => !MARKS.has(s.key)),
      'key',
    ),
    reviewStates: byKey(d.reviewStates, 'cardId'),
    reviewLog: byKey(d.reviewLog, 'logId'),
  };
}
async function restoreLikeApp(text: string, name: string) {
  const p = parseBackup(text);
  if (!p.ok) throw new Error(p.errors.join(' '));
  const db = await openFlashcardsDb(name);
  await restoreBackup(db, withRestoredBackupInfo(withBackupMark(p.data, p.summary.exportedAt, repo.LAST_BACKUP_KEY), p.summary.exportedAt));
  return { db, summary: p.summary, data: p.data };
}
async function notionView(db: DB, c: Card) {
  const tx = db.transaction(['cards', 'reviewLog']);
  const g = await repo.notionHistories(tx.objectStore('cards'), tx.objectStore('reviewLog'), c);
  await tx.done;
  const groups = g.map((x) => [x.cardId, x.entries.map((e) => `${e.day}:${e.rating}`).sort().join(',')]).sort();
  return { groups, evidence: notionEvidence(g) };
}
async function plans(db: DB, days: string[]) {
  const metas = await repo.loadAllMeta(db);
  const states = await repo.loadReviewStates(db);
  return days.map((d) => planDay(metas, states, d, { dailyMinutes: 25, remaining: 25, newToday: 0 }).due.slice().sort());
}

describe('fidélité : sauvegarde puis restauration avec toutes les données des lots A et B', () => {
  it('échéances, progression, historiques par notion (cartes supprimées et remplacées), contrôle de l’accélération, temps quotidien, vérifications', async () => {
    const rows = [
      ...['A0', 'A1', 'A2', 'A3'].map((x, i) => [x, 'Droit public', 'Institutions', 'Conseil constitutionnel', `Question ${x} sur le Conseil constitutionnel ${i} ?`, `Réponse ${x}`]),
      ...['B0', 'B1', 'B2', 'B3'].map((x, i) => [x, 'Économie', 'Monnaie', 'Inflation', `Question ${x} sur l’inflation ${i} ?`, `Réponse ${x}`]),
      ['X', 'Droit public', 'Institutions', 'Conseil constitutionnel', 'Qui peut saisir le Conseil constitutionnel ?', '60 députés ou 60 sénateurs.'],
    ];
    const { db, card } = await library(rows);
    const id = async (x: string) => (await card(x)).cardId;
    const [a0, a1, a2, a3, b0, b1, b2, b3, x] = await Promise.all(['A0', 'A1', 'A2', 'A3', 'B0', 'B1', 'B2', 'B3', 'X'].map(id));
    // Révisions sur plusieurs jours : états, historique, reprises de cartes ratées
    await revise(db, [a0!, a1!, a2!, a3!, b0!, b1!, b3!, x!], ['good', 'good', 'again', 'good', 'good', 'easy', 'good', 'good'], addDays(D, -40));
    await revise(db, [a0!, a1!, a2!, b0!, b3!, x!], ['good', 'good', 'good', 'again', 'good', 'good'], addDays(D, -33));
    // Tests libres : réussite sans effet sur une carte jamais révisée, échec sur une carte révisée
    await freeTest(db, b2!, 'good', addDays(D, -30));
    await freeTest(db, a3!, 'again', addDays(D, -29));
    // Carte supprimée : ses preuves restent comptées dans sa notion
    await repo.deleteCard(db, b3!);
    // Remplacement par une question entièrement différente, puis révisions de la nouvelle question
    await edit(db, await card('X'), { question: 'Combien de membres compte le Conseil constitutionnel ?', reponse: 'Neuf membres nommés.' }, addDays(D, -20));
    await revise(db, [x!], ['good'], addDays(D, -19));
    await revise(db, [x!], ['good'], addDays(D, -16));
    // Reformulation : vérification programmée le lendemain
    await db.put('reviewStates', state(a0!, addDays(D, 20), 30));
    await edit(db, await card('A0'), { question: 'Sur le Conseil constitutionnel, question A0 numéro 0 ?' }, D, '08');
    // Carte accélérée et contrôle de l'accélération (palier de 30 jours suspendu)
    await db.put('reviewStates', { ...state(a1!, addDays(D, 25), 30), accel: 30 });
    await repo.setSetting(db, ACCEL_OUTCOMES_KEY, {
      normal: Array.from({ length: 40 }, (_, i) => ({ day: addDays(D, -i - 1), failed: i % 10 === 0 })),
      d14: Array.from({ length: 12 }, (_, i) => ({ day: addDays(D, -i - 1), failed: false })),
      d30: Array.from({ length: 30 }, (_, i) => ({ day: addDays(D, -i - 1), failed: i % 2 === 0 })),
    });
    await repo.setDailyMinutes(db, 25);
    await repo.saveStudiedProgram(db, new Set([(await card('A0')).pathKey, (await card('B0')).pathKey]), at(D, '07'));
    // Révision du jour interrompue après une carte
    await revise(db, [a2!, b0!], ['good', 'good'], D, 1);

    const source = await readAllData(db);
    expect(source.reviewStates.find((s) => s.cardId === a0)!.checkDay).toBe(addDays(D, 1));
    expect(source.cards.find((c) => c.cardId === x)!.historyFrom).toBeDefined();
    expect(source.reviewLog.some((e) => e.questionFrom)).toBe(true);
    expect(source.reviewLog.some((e) => e.noEffect)).toBe(true);
    expect(source.reviewLog.some((e) => e.cardId === b3 && e.unit)).toBe(true);

    const h = new FakeHandle();
    expect(await startSave(db, chrome(h).env, 'main', at(D, '18'))).toMatchObject({ status: 'saved' });
    const text = await h.content.text();
    const first = await restoreLikeApp(text, `lotC-fid-${++n}`);
    expect(first.summary.warnings).toEqual([]);
    const restored = await readAllData(first.db);

    // Données identiques, à une exception près, sans effet : une ligne d'historique sans notion (rattachement différé
    // du lot A) reçoit à la restauration la notion actuelle de sa carte, celle qu'elle représentait déjà.
    const cardOf = new Map(source.cards.map((c) => [c.cardId, c]));
    const settled = source.reviewLog.map((e) => {
      const c = cardOf.get(e.cardId);
      return e.unit === undefined && c && sameQuestion(e, c.historyFrom) ? { ...e, unit: c.pathKey } : e;
    });
    expect(comparable(restored)).toEqual(comparable({ ...source, reviewLog: settled }));
    // Dernière sauvegarde : celle que l'on vient de restaurer
    expect(await lastBackupOf(first.db)).toEqual({ at: at(D, '18'), confirmed: true });
    expect(await lastInfo(first.db)).toMatchObject({ cards: source.cards.length, reviewLog: source.reviewLog.length });

    // Comportement identique
    const days = [D, addDays(D, 1), addDays(D, 7), addDays(D, 30)];
    const due = await plans(db, days);
    expect(await plans(first.db, days)).toEqual(due);
    expect(due[0]).not.toContain(a0);
    expect(due[1]).toContain(a0);
    for (const c of [await card('A2'), await card('B0'), await card('X')]) expect(await notionView(first.db, c)).toEqual(await notionView(db, c));
    expect((await notionView(first.db, await card('B0'))).groups.some(([cid]) => cid!.startsWith(b3!))).toBe(true);
    expect((await notionView(first.db, await card('A2'))).groups.filter(([cid]) => cid!.startsWith(x!))).toHaveLength(2);
    const samples = parseSamples(await repo.getSetting(first.db, ACCEL_OUTCOMES_KEY, null));
    expect([levelAllowed(samples, 14, D), levelAllowed(samples, 30, D)]).toEqual([true, false]);
    expect(await repo.getDailyMinutes(first.db)).toBe(25);
    expect(await repo.getSetting(first.db, STUDIED_KEY, null)).toEqual(await repo.getSetting(db, STUDIED_KEY, null));
    expect((await repo.getInProgressSessions(first.db)).map((s) => s.sessionId)).toEqual((await repo.getInProgressSessions(db)).map((s) => s.sessionId));

    // Deuxième génération : sauvegarde de l'appareil restauré, restaurée à son tour : strictement identique
    const o = other();
    await startSave(first.db, o.env, 'main', at(D, '19'));
    const second = await restoreLikeApp(await o.downloads[0]!.blob.text(), `lotC-fid-${++n}`);
    expect(comparable(await readAllData(second.db))).toEqual(comparable(restored));
  });
});

// ---------- Compatibilité ----------

/** Restaure une sauvegarde d'une version précédente puis vérifie données et comportement ; renvoie un résumé. */
async function checkOldBackup(text: string, label: string) {
  const p = parseBackup(text);
  if (!p.ok) throw new Error(`${label} : ${p.errors.join(' ')}`);
  const { db } = await restoreLikeApp(text, `lotC-old-${++n}`);
  const restored = await readAllData(db);
  const data = p.data;
  expect(restored.cards.length, label).toBe(data.cards.length);
  // Cartes identiques ; seule ajout : `historyFrom` pour une progression réinitialisée avant la v1.3
  const reset = new Set(restored.cards.filter((c) => c.historyFrom).map((c) => c.cardId));
  expect(
    byKey(
      restored.cards.map(({ historyFrom: _h, ...c }) => c),
      'cardId',
    ),
    label,
  ).toEqual(byKey(data.cards, 'cardId'));
  for (const c of restored.cards.filter((c) => reset.has(c.cardId))) expect(data.reviewStates.some((s) => s.cardId === c.cardId), label).toBe(false);
  // Échéances et progression individuelle identiques
  expect(byKey(restored.reviewStates, 'cardId'), label).toEqual(byKey(data.reviewStates, 'cardId'));
  // Historique identique ; seule ajout : la notion de la carte (sauf cartes supprimées ou réinitialisées)
  const cardOf = new Map(restored.cards.map((c) => [c.cardId, c]));
  expect(byKey(restored.reviewLog, 'logId'), label).toEqual(
    byKey(
      data.reviewLog.map((e) => {
        const c = cardOf.get(e.cardId);
        return e.unit === undefined && c && sameQuestion(e, c.historyFrom) ? { ...e, unit: c.pathKey } : e;
      }),
      'logId',
    ),
  );
  expect(byKey(restored.sessions, 'sessionId'), label).toEqual(byKey(data.sessions, 'sessionId'));
  expect(comparable(restored).settings, label).toEqual(comparable(data).settings);
  // L'application fonctionne : plan du jour, historique par notion, séances reprises
  const metas = await repo.loadAllMeta(db);
  expect(metas.length, label).toBe(data.cards.length);
  for (const c of restored.cards.slice(0, 5)) await notionView(db, c);
  // Sauvegarde par la v1.3 puis restauration : identique
  const o = other();
  expect((await startSave(db, o.env, 'main')).status, label).toBe('downloaded');
  const again = await restoreLikeApp(await o.downloads[0]!.blob.text(), `lotC-old-${++n}`);
  expect(comparable(await readAllData(again.db)), label).toEqual(comparable(restored));
  return { db, data, restored, reset, summary: p.summary };
}

describe('compatibilité : sauvegardes des versions précédentes', () => {
  it('1.2.0 : fichier écrit par le code de la version 1.2.0 (cartes fictives), restauré et sauvegardé à nouveau à l’identique', async () => {
    const r = await checkOldBackup(SAUVEGARDE_120, '1.2.0');
    expect(r.summary).toMatchObject({ version: 3, appVersion: '1.2.0', warnings: [] });
    expect(r.data.cards).toHaveLength(11);
    expect(r.data.reviewLog).toHaveLength(32);
    // Carte réinitialisée dans la 1.2.0 : nouvelle question pour la v1.3 (son ancien historique ne compte pas pour elle)
    expect(r.reset.size).toBe(1);
    // Carte supprimée dans la 1.2.0 : son historique est conservé, sans notion
    const ids = new Set(r.data.cards.map((c) => c.cardId));
    const orphan = r.restored.reviewLog.filter((e) => !ids.has(e.cardId));
    expect(orphan.length).toBeGreaterThan(0);
    expect(orphan.every((e) => e.unit === undefined)).toBe(true);
    // Échéances : chaque carte revient le jour prévu par la 1.2.0
    const day = '2026-10-20';
    const due = (await plans(r.db, [day]))[0]!;
    for (const s of r.data.reviewStates) expect(due.includes(s.cardId)).toBe(s.dueDay <= day);
    // Test libre en pause conservé et repris
    expect((await repo.getInProgressSessions(r.db)).map((s) => s.mode)).toEqual(['libre']);
  });

  it('formats 2 (versions 0.2 et 0.3) et 1 (version 0.1), reconstitués à partir de la sauvegarde 1.2.0', async () => {
    const v3 = JSON.parse(SAUVEGARDE_120) as BackupData & Record<string, unknown> & { counts: { cards: number } };
    const { appVersion: _a, schemaVersion: _s, checksum: _c, counts, ...rest } = v3;
    const v2 = { ...rest, version: 2, counts: { cards: counts.cards } };
    await checkOldBackup(JSON.stringify(v2), 'format 2');
    const { reviewStates: _rs, reviewLog: _rl, ...v1 } = { ...v2, version: 1 };
    const sessions = v1.sessions.filter((s: TestSession) => s.mode !== 'revision');
    const r1 = await checkOldBackup(JSON.stringify({ ...v1, sessions }), 'format 1');
    expect(r1.restored.reviewStates).toHaveLength(0);
  });

  // Vraies sauvegardes des versions 1.0.0, 1.1.0 et 1.2.0 transmises par Al : dossier donné par FLASHCARD_SAUVEGARDES
  // (jamais dans le dépôt : données personnelles). Rapport dans /tmp/lotC-vraies-sauvegardes.txt.
  const dir = process.env.FLASHCARD_SAUVEGARDES;
  it.skipIf(!dir || !existsSync(dir))('vraies sauvegardes des versions précédentes (dossier FLASHCARD_SAUVEGARDES)', async () => {
    const files = readdirSync(dir!).filter((f) => f.toLowerCase().endsWith('.json'));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const r = await checkOldBackup(readFileSync(join(dir!, f), 'utf-8'), f);
      const c = r.summary.counts;
      appendFileSync(
        '/tmp/lotC-vraies-sauvegardes.txt',
        `${f} : version ${r.summary.appVersion ?? '?'} (format ${r.summary.version}), ${c.cards} cartes, ${c.reviewStates} états, ${c.reviewLog} lignes d'historique, ${c.sessions} séances, ${c.settings} réglages ; ${r.reset.size} carte(s) réinitialisée(s) ; avertissements : ${r.summary.warnings.length} ; restauration et nouvelle sauvegarde identiques\n`,
      );
    }
  }, 300_000);
});

// ---------- Ajustements demandés à la validation du lot C (livrés avec le lot D) ----------

describe('copie avant restauration : seule une écriture directe vérifiée dispense de l’attestation', () => {
  it('Chrome : écriture relue ; iPhone : partage confirmé ; autres : téléchargement', async () => {
    const { db } = await library(rowsOf(5));
    const file = await startSave(db, chrome(new FakeHandle(SAFETY_FILE_NAME)).env, 'copy', at(D, '09'));
    const shared = await startSave(db, iphone(async () => undefined).env, 'copy', at(D, '10'));
    const downloaded = await startSave(db, other().env, 'copy', at(D, '11'));
    expect([file.status, shared.status, downloaded.status]).toEqual(['saved', 'saved', 'downloaded']);
    expect([isVerifiedWrite(file), isVerifiedWrite(shared), isVerifiedWrite(downloaded)]).toEqual([true, false, false]);
    expect(isVerifiedWrite({ status: 'unconfirmed', at: 'x', name: 'n', counts: { cards: 0, reviewLog: 0 } })).toBe(false);
  });
});

describe('rappel de l’accueil : sauvegarde confirmée ou simple tentative', () => {
  const now = new Date('2026-12-20T10:00:00.000Z');
  it('un seul rappel, au même rythme : aucune sauvegarde, ou plus de 7 jours', () => {
    expect(backupReminder(null, now)).toBe('Aucune sauvegarde de vos données sur cet appareil.');
    expect(backupReminder({ at: '2026-12-15T10:00:00.000Z', confirmed: true }, now)).toBeNull();
    expect(backupReminder({ at: '2026-12-15T10:00:00.000Z', confirmed: false }, now)).toBeNull();
    expect(backupReminder({ at: '2026-12-13T10:00:00.000Z', confirmed: true }, now)).toBeNull();
  });
  it('au-delà : un seul texte, sans mention technique (version 1.3.0)', () => {
    expect(backupReminder({ at: '2026-12-10T10:00:00.000Z', confirmed: true }, now)).toBe('Dernière sauvegarde il y a 10 jours.');
    expect(backupReminder({ at: '2026-12-10T10:00:00.000Z', confirmed: false }, now)).toBe('Dernière sauvegarde il y a 10 jours.');
  });
  it('dernière sauvegarde notée : confirmée (Chrome, iPhone) ou non (téléchargement, ancienne date seule)', async () => {
    const { db } = await library(rowsOf(5));
    await startSave(db, other().env, 'main', at(D, '09'));
    expect(await lastBackupOf(db)).toEqual({ at: at(D, '09'), confirmed: false });
    expect(backupReminder(await lastBackupOf(db), new Date(at(addDays(D, 9))))).toBe('Dernière sauvegarde il y a 9 jours.');
    await startSave(db, iphone(async () => undefined).env, 'main', at(D, '10'));
    expect(backupReminder(await lastBackupOf(db), new Date(at(addDays(D, 9))))).toBe('Dernière sauvegarde il y a 9 jours.');
    // Date seule (version 1.2.0 ou restauration) : comptée comme sauvegarde
    const { db: old } = await library(rowsOf(2));
    await repo.setSetting(old, repo.LAST_BACKUP_KEY, at(D, '09'));
    expect(await lastBackupOf(old)).toEqual({ at: at(D, '09'), confirmed: true });
  });
});
