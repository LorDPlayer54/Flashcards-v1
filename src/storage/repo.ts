// Accès aux données. Toutes les écritures d'un import se font dans UNE transaction (tout ou rien).
import type { AnswerRecord, Card, CardMeta, Collection, ScopeSpec, TestSession } from '../domain/types';
import { newId } from '../domain/text';
import { applyRulesToDrafts, computeContentHash, type CardDraft } from '../imports/buildCards';
import type { CardContent } from '../library/cardForm';
import { planImport, type ImportPlan } from '../imports/importPlan';
import { dayContext, freeTestInfo, passagesFromLog, planDay, sameQueue, type DayContext, type ReviewPlan } from '../review/queue';
import { addDays, applyFreeTest, applyRevision, localDay, type AccelMark, type FreeSignal, type Rating, type ReviewLogEntry, type ReviewState } from '../review/schedule';
import { classifyChange, type ChangeKind } from '../imports/changeKind';
import {
  ACCEL_OUTCOMES_KEY,
  applyDecision,
  asSecondSuccess,
  chooseTarget,
  individualHistory,
  isFirstSeries,
  sameQuestion,
  notionEvidence,
  notionLevel,
  outcomeOf,
  parseSamples,
  pushOutcome,
  type AccelSamples,
  type HistoryEntry,
  type NotionLevel,
} from '../review/acceleration';
import { DAILY_MINUTES_KEY, dailyMinutesError, parseDailyMinutes } from '../review/dailyTime';
import { addMergeRules, applyLabelRules, LABEL_RULES_KEY, type LabelLevel, type LabelRule } from '../taxonomy/labelMerge';
import { buildTaxonomy, nodeDepth, nodeIdFor, pathInScope, pathKeyOf, ROOT_ID, scopeKeyBounds, segmentsOf, segmentsOfNodeId } from '../taxonomy/tree';
import { effectiveStudied, parseStudied, STUDIED_KEY, studiedMetas, toStored, unitsFromHistory, type StudiedProgram } from '../program/studied';
import { applyTestFilters, NO_FILTERS, resolveScope } from '../tests/selection';
import { createSession, fitToToday, ratingOf, withDeadline } from '../tests/session';
import type { DB } from './db';

/**
 * Marque une requête comme « suivie » dès sa création : si la transaction est annulée avant que le Promise.all
 * final ne soit atteint (ex. erreur levée en construisant une écriture suivante), son rejet AbortError
 * n'est pas signalé comme promesse non gérée. L'erreur d'origine reste propagée par le try/catch appelant.
 */
function guard<T>(p: Promise<T>): Promise<T> {
  p.catch(() => undefined);
  return p;
}

/** Retire les propriétés undefined (IndexedDB conserve sinon des clés vides). */
function stripUndefined<T extends object>(obj: T): T {
  const out = {} as T;
  for (const [k, v] of Object.entries(obj)) if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  return out;
}

/**
 * v1.3 (correction I4) : avant qu'une question quitte sa notion (carte supprimée, seule ou avec sa collection, ou
 * progression réinitialisée), ses évaluations sont rattachées à la notion où elle était classée (champ `unit`), y
 * compris celles enregistrées avant la v1.3 : elles restent des preuves pour cette notion. Les évaluations antérieures
 * à Card.historyFrom appartiennent à une ancienne question et ne sont pas touchées. La migration v4 n'a ainsi pas à
 * réécrire tout l'historique.
 */
async function settleUnits(
  log: { index(name: 'byCard'): { getAll(q: string): Promise<ReviewLogEntry[]> }; put(v: ReviewLogEntry): Promise<unknown> },
  card: Pick<Card, 'cardId' | 'pathKey' | 'historyFrom'>,
): Promise<string | undefined> {
  const writes: Promise<unknown>[] = [];
  let lastAt: string | undefined;
  for (const e of await log.index('byCard').getAll(card.cardId)) {
    if (!lastAt || e.at > lastAt) lastAt = e.at;
    if (e.unit !== card.pathKey && sameQuestion(e, card.historyFrom)) writes.push(log.put({ ...e, unit: card.pathKey }));
  }
  await Promise.all(writes);
  return lastAt;
}

/** Date locale d'un horodatage (date du jour si l'horodatage n'est pas une date). */
function dayOfIso(iso: string): string {
  const t = Date.parse(iso);
  return localDay(Number.isNaN(t) ? new Date() : new Date(t));
}

/**
 * v1.3 (lot B) : effet d'une modification de carte classée automatiquement (import ou formulaire), dans la transaction
 * de l'appelant. Renvoie la valeur de Card.historyFrom à enregistrer.
 *  - aucun changement ou changement léger : rien ;
 *  - reformulation : la carte, si elle est déjà en révision, est proposée dès le lendemain pour vérification
 *    (ReviewState.checkDay), sans changer son échéance ;
 *  - question différente : nouvelle question. Ses évaluations passées restent des preuves pour sa notion (settleUnits),
 *    son état de mémorisation est supprimé et son historique individuel recommence (historyFrom, postérieur à toutes
 *    ses évaluations). Les remplacements successifs gardent chacun leurs preuves (ReviewLogEntry.questionFrom).
 */
async function applyChange(
  states: { get(id: string): Promise<ReviewState | undefined>; put(v: ReviewState): Promise<unknown>; delete(id: string): Promise<unknown> },
  log: Parameters<typeof settleUnits>[0],
  existing: Card,
  kind: ChangeKind,
  now: string,
  today: string,
): Promise<string | undefined> {
  if (kind === 'different') {
    const lastAt = await settleUnits(log, existing);
    await states.delete(existing.cardId);
    return lastAt && lastAt >= now ? new Date(Date.parse(lastAt) + 1).toISOString() : now;
  }
  if (kind === 'reworded') {
    const st = await states.get(existing.cardId);
    const checkDay = addDays(today, 1);
    if (st && st.dueDay > checkDay && (st.checkDay === undefined || st.checkDay > checkDay)) await states.put({ ...st, checkDay });
  }
  return existing.historyFrom;
}

export function toMeta(c: Card): CardMeta {
  return stripUndefined({
    cardId: c.cardId,
    collectionId: c.collectionId,
    matiere: c.matiere,
    theme: c.theme,
    lecon: c.lecon,
    notion: c.notion,
    formatQuestion: c.formatQuestion,
    difficulte: c.difficulte,
    typePedagogique: c.typePedagogique,
    sourceRow: c.sourceRow,
  });
}

// ---------- Collections ----------

export async function listCollections(db: DB): Promise<Collection[]> {
  const all = await db.getAll('collections');
  return all.sort((a, b) => a.seq - b.seq);
}

// ---------- Cartes ----------

/**
 * Charge la projection légère de toutes les cartes, par lots, triée dans l'ordre de la bibliothèque
 * (ordre de création des collections, puis rang dans le fichier).
 * Les textes longs ne sont pas conservés en mémoire.
 */
export async function loadAllMeta(db: DB, batchSize = 1000): Promise<CardMeta[]> {
  const collections = await listCollections(db);
  const seq = new Map(collections.map((c) => [c.collectionId, c.seq]));
  const metas: CardMeta[] = [];
  let lastKey: string | undefined;
  for (;;) {
    const range = lastKey === undefined ? undefined : IDBKeyRange.lowerBound(lastKey, true);
    const batch = await db.getAll('cards', range, batchSize);
    for (const c of batch) metas.push(toMeta(c));
    if (batch.length < batchSize) break;
    lastKey = batch[batch.length - 1]!.cardId;
  }
  return sortLibraryOrder(metas, seq);
}

/** Ordre de la bibliothèque : ordre de création des collections, puis rang dans le fichier, puis identifiant. */
export function sortLibraryOrder(metas: CardMeta[], seq: ReadonlyMap<string, number>): CardMeta[] {
  return metas.sort(
    (a, b) =>
      (seq.get(a.collectionId) ?? Number.MAX_SAFE_INTEGER) - (seq.get(b.collectionId) ?? Number.MAX_SAFE_INTEGER) ||
      a.sourceRow - b.sourceRow ||
      (a.cardId < b.cardId ? -1 : a.cardId > b.cardId ? 1 : 0),
  );
}

/** Charge des cartes complètes dans l'ordre demandé ; les identifiants introuvables sont ignorés. */
export async function getCards(db: DB, ids: readonly string[]): Promise<Card[]> {
  const tx = db.transaction('cards', 'readonly');
  const found = await Promise.all(ids.map((id) => tx.store.get(id)));
  await tx.done;
  return found.filter((c): c is Card => c !== undefined);
}

export async function getCard(db: DB, id: string): Promise<Card | undefined> {
  return db.get('cards', id);
}

export async function getCardsOfCollection(db: DB, collectionId: string): Promise<Card[]> {
  return db.getAllFromIndex('cards', 'byCollection', collectionId);
}

export async function countCards(db: DB): Promise<number> {
  return db.count('cards');
}

/**
 * Supprime une carte et son état de mémorisation (même transaction).
 * L'historique des évaluations (reviewLog) et les sessions passées sont conservés ; v1.3 : ses évaluations restent
 * rattachées à la notion de la carte (settleUnits).
 */
export async function deleteCard(db: DB, cardId: string): Promise<void> {
  const tx = db.transaction(['cards', 'reviewStates', 'reviewLog'], 'readwrite');
  const card = await tx.objectStore('cards').get(cardId);
  if (card) await settleUnits(tx.objectStore('reviewLog'), card);
  await Promise.all([tx.objectStore('cards').delete(cardId), tx.objectStore('reviewStates').delete(cardId), tx.done]);
}

// ---------- Lot 3B : saisie et modification manuelles ----------

export const MANUAL_COLLECTION_NAME = "Cartes saisies dans l'application";
export const MANUAL_SOURCE = "Saisie dans l'application";

/** La carte a été modifiée ailleurs (autre onglet, import, fusion) depuis l'ouverture du formulaire : rien n'est écrit. */
export class CardConflictError extends Error {
  constructor(message = "Cette carte a été modifiée ailleurs depuis l'ouverture du formulaire.") {
    super(message);
    this.name = 'CardConflictError';
  }
}

/** Empreinte et chemin d'un contenu de carte (mêmes règles qu'à l'import). */
function derivedOf(content: CardContent): Pick<Card, 'pathKey' | 'contentHash'> {
  return { pathKey: pathKeyOf(content), contentHash: computeContentHash(content) };
}

/**
 * Ajoute une carte saisie dans l'application, en une transaction. Collection : une collection existante, ou la
 * collection « Cartes saisies dans l'application » (créée à la première carte). La carte est placée en fin de
 * collection (ordre de la bibliothèque) ; elle n'a pas d'identifiant source.
 */
export async function createCard(
  db: DB,
  req: { content: CardContent; collection: { kind: 'manual' } | { kind: 'existing'; collectionId: string }; now?: string },
): Promise<Card> {
  const now = req.now ?? new Date().toISOString();
  const tx = db.transaction(['cards', 'collections'], 'readwrite');
  try {
    const collections = tx.objectStore('collections');
    const all = await collections.getAll();
    let collection =
      req.collection.kind === 'existing' ? all.find((c) => c.collectionId === (req.collection as { collectionId: string }).collectionId) : all.find((c) => c.manual);
    if (req.collection.kind === 'existing' && !collection) throw new Error('Collection introuvable : la carte n’a pas été ajoutée.');
    if (!collection) {
      collection = {
        collectionId: newId(),
        name: MANUAL_COLLECTION_NAME,
        sourceFiles: [],
        createdAt: now,
        updatedAt: now,
        seq: all.reduce((max, c) => Math.max(max, c.seq), 0) + 1,
        manual: true,
      };
    }
    const siblings = await tx.objectStore('cards').index('byCollection').getAll(collection.collectionId);
    const card: Card = stripUndefined({
      ...req.content,
      ...derivedOf(req.content),
      cardId: newId(),
      collectionId: collection.collectionId,
      sourceRow: siblings.reduce((max, c) => Math.max(max, c.sourceRow), 0) + 1,
      sourceFile: MANUAL_SOURCE,
      createdAt: now,
      updatedAt: now,
    });
    await Promise.all([guard(collections.put({ ...collection, updatedAt: now })), guard(tx.objectStore('cards').add(card)), tx.done]);
    return card;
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

/**
 * Modifie le contenu d'une carte, en une transaction :
 *  - identité et provenance conservées (cardId, collection, identifiant source, rang, fichier, date de création) ;
 *  - historique des révisions conservé ; v1.3 (lot B) : effet sur la mémorisation décidé par l'application selon le
 *    classement de la modification (léger, reformulation, question différente ; voir applyChange), sans question ;
 *  - contrôle de concurrence : la carte doit être celle chargée dans le formulaire (`expectedUpdatedAt`),
 *    sinon CardConflictError et rien n'est écrit.
 */
export async function updateCard(
  db: DB,
  req: { cardId: string; expectedUpdatedAt: string; content: CardContent; now?: string; today?: string },
): Promise<Card> {
  const now = req.now ?? new Date().toISOString();
  const today = req.today ?? dayOfIso(now);
  const tx = db.transaction(['cards', 'reviewStates', 'reviewLog'], 'readwrite');
  try {
    const cards = tx.objectStore('cards');
    const existing = await cards.get(req.cardId);
    if (!existing) throw new CardConflictError('Cette carte a été supprimée entre-temps.');
    if (existing.updatedAt !== req.expectedUpdatedAt) throw new CardConflictError();
    // v1.3 (lot B) : effet décidé par l'application, sans question (voir applyChange)
    const kind = classifyChange(existing, req.content);
    const historyFrom = await applyChange(tx.objectStore('reviewStates'), tx.objectStore('reviewLog'), existing, kind, now, today);
    const card: Card = stripUndefined({
      ...req.content,
      ...derivedOf(req.content),
      cardId: existing.cardId,
      collectionId: existing.collectionId,
      externalId: existing.externalId,
      duplicateExternalId: existing.duplicateExternalId,
      sourceRow: existing.sourceRow,
      sourceFile: existing.sourceFile,
      createdAt: existing.createdAt,
      updatedAt: now,
      editedAt: now,
      historyFrom,
    });
    await Promise.all([guard(cards.put(card)), tx.done]);
    return card;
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

/** Supprime une collection et toutes ses cartes, atomiquement. Renvoie le nombre de cartes supprimées. */
export async function deleteCollection(db: DB, collectionId: string): Promise<number> {
  const tx = db.transaction(['cards', 'collections', 'reviewStates', 'reviewLog'], 'readwrite');
  const index = tx.objectStore('cards').index('byCollection');
  const states = tx.objectStore('reviewStates');
  const log = tx.objectStore('reviewLog');
  let removed = 0;
  let cursor = await index.openCursor(IDBKeyRange.only(collectionId));
  while (cursor) {
    await settleUnits(log, cursor.value);
    await states.delete(cursor.primaryKey);
    await cursor.delete();
    removed++;
    cursor = await cursor.continue();
  }
  await tx.objectStore('collections').delete(collectionId);
  await tx.done;
  return removed;
}

// ---------- Suppression ciblée multi-collections (v1.2) ----------

/** Une collection concernée par une suppression ciblée */
export interface DeletionTarget {
  collectionId: string;
  /** Vrai seulement si l'utilisatrice a choisi explicitement la collection entière (registre supprimé avec ses cartes) */
  whole: boolean;
  /** Identifiants de TOUTES les cartes de la collection tels qu'affichés à l'utilisatrice (instantané à valider) */
  snapshot: readonly string[];
  /** Cartes à supprimer (sélection partielle) ; ignoré si `whole` */
  cardIds: readonly string[];
  /**
   * Classement affiché (pathKeyOf) de chaque carte de la collection au moment de la sélection. Pour une sélection
   * partielle, la suppression est refusée si une carte a changé de matière, thème, leçon ou notion depuis : la sélection
   * par thème ou par notion ne correspondrait plus au périmètre choisi.
   */
  paths?: Readonly<Record<string, string>>;
}

export type DeletionOutcome =
  | { status: 'deleted'; cards: number; collections: number; wholeCollections: number }
  /** La bibliothèque a changé depuis l'aperçu : rien n'a été supprimé, la sélection doit être vérifiée de nouveau */
  | { status: 'changed'; reason: string };

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every((x) => b.has(x));

/**
 * Supprime, en UNE transaction, les cartes désignées (par identifiant) de plusieurs collections, avec leurs états de
 * mémorisation, et le registre des seules collections choisies en entier. L'instantané affiché est revalidé DANS la
 * transaction avant toute écriture : toute divergence (carte ajoutée, supprimée, déplacée, collection disparue)
 * annule tout. Séances et réglages ne sont pas touchés ; l'historique (reviewLog) est conservé, ses lignes restant
 * rattachées à la notion des cartes supprimées (v1.3, settleUnits). Une erreur annule l'ensemble.
 * `onProgress` (tests) est appelé après chaque suppression de carte.
 */
export async function deleteSelection(db: DB, targets: readonly DeletionTarget[], onProgress?: (deleted: number) => void): Promise<DeletionOutcome> {
  if (targets.length === 0) throw new Error('Aucune sélection à supprimer.');
  const ids = targets.map((t) => t.collectionId);
  if (new Set(ids).size !== ids.length) throw new Error('Une collection est désignée plusieurs fois.');
  const tx = db.transaction(['cards', 'reviewStates', 'collections', 'reviewLog'], 'readwrite');
  try {
    const cards = tx.objectStore('cards');
    const states = tx.objectStore('reviewStates');
    const collections = tx.objectStore('collections');
    const log = tx.objectStore('reviewLog');
    const byCollection = cards.index('byCollection');
    const bail = (reason: string): DeletionOutcome => {
      tx.done.catch(() => undefined);
      tx.abort();
      return { status: 'changed', reason };
    };
    // 1. Validation complète, sans aucune écriture
    const toDelete = new Set<string>();
    let wholeCount = 0;
    for (const t of targets) {
      if (!(await collections.get(t.collectionId))) return bail('une collection a disparu');
      const current = new Set((await byCollection.getAllKeys(IDBKeyRange.only(t.collectionId))) as string[]);
      if (!sameSet(current, new Set(t.snapshot))) return bail('les cartes d’une collection ont changé');
      if (!t.whole && t.paths) {
        const paths = t.paths;
        const inCollection = await byCollection.getAll(IDBKeyRange.only(t.collectionId));
        if (inCollection.some((c) => paths[c.cardId] !== pathKeyOf(c))) return bail('le classement d’une carte a changé');
      }
      if (t.whole) {
        wholeCount++;
        for (const id of current) toDelete.add(id);
      } else {
        for (const id of t.cardIds) {
          if (!current.has(id)) return bail('une carte sélectionnée n’est plus dans sa collection');
          toDelete.add(id);
        }
      }
    }
    // 2. Écritures : cartes et états des seules cartes désignées, puis registre des collections choisies en entier
    let n = 0;
    for (const id of toDelete) {
      const card = await cards.get(id);
      if (card) await settleUnits(log, card);
      await Promise.all([cards.delete(id), states.delete(id)]);
      n++;
      onProgress?.(n);
    }
    for (const t of targets) if (t.whole) await collections.delete(t.collectionId);
    await tx.done;
    return { status: 'deleted', cards: toDelete.size, collections: targets.length, wholeCollections: wholeCount };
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

// ---------- Import ----------

export type ImportTarget = { kind: 'new'; name: string } | { kind: 'existing'; collectionId: string };

export interface ImportOutcome {
  collectionId: string;
  added: number;
  updated: number;
  unchanged: number;
  keptAbsent: number;
  /** Plan réellement appliqué (recalculé dans la transaction) */
  plan: ImportPlan;
  /** v1.3 (lot B) : cartes dont la question est devenue différente (reparties comme nouvelles) */
  replaced: number;
  /** v1.3 (lot B) : cartes reformulées, proposées le lendemain pour vérification */
  toVerify: number;
}

export interface CommitImportOptions {
  /** Date locale du jour (par défaut, celle de `now`) : sert à la vérification des cartes reformulées */
  today?: string;
}

function draftToCard(d: CardDraft, collectionId: string, cardId: string, sourceFile: string, createdAt: string, now: string): Card {
  return stripUndefined({
    cardId,
    collectionId,
    externalId: d.externalId,
    matiere: d.matiere,
    theme: d.theme,
    lecon: d.lecon,
    notion: d.notion,
    typePedagogique: d.typePedagogique,
    difficulte: d.difficulte,
    formatQuestion: d.formatQuestion,
    question: d.question,
    rawQuestion: d.rawQuestion,
    options: d.options,
    correctOptionId: d.correctOptionId,
    reponse: d.reponse,
    explication: d.explication,
    astucePiege: d.astucePiege,
    sourceRow: d.sourceRow,
    pathKey: pathKeyOf(d),
    sourceFile,
    contentHash: d.contentHash,
    createdAt,
    updatedAt: now,
  });
}

/**
 * Importe des brouillons de cartes en UNE transaction (v1.1, I2) :
 * la comparaison avec la collection est refaite DANS la transaction d'écriture, sur l'état réel de la base.
 * IndexedDB exécutant l'une après l'autre deux transactions d'écriture sur les mêmes magasins,
 * deux imports simultanés du même fichier ne peuvent pas créer de doublon : le second voit les cartes du premier.
 * L'index unique (collectionId, externalId) sert de garde-fou supplémentaire.
 * En cas d'erreur, la transaction est annulée : la bibliothèque reste inchangée.
 */
export async function commitImport(
  db: DB,
  target: ImportTarget,
  fileName: string,
  drafts: CardDraft[],
  now: string = new Date().toISOString(),
  options: CommitImportOptions = {},
): Promise<ImportOutcome> {
  const tx = db.transaction(['cards', 'collections', 'reviewStates', 'settings', 'reviewLog'], 'readwrite');
  tx.done.catch(() => undefined); // lectures entre les écritures (lot B) : une annulation peut précéder l'attente finale
  const collections = tx.objectStore('collections');
  const cards = tx.objectStore('cards');
  const today = options.today ?? dayOfIso(now);
  let replaced = 0;
  let toVerify = 0;
  try {
    let collection: Collection;
    let existing: Card[] = [];
    if (target.kind === 'new') {
      const all = await collections.getAll();
      const seq = all.reduce((max, c) => Math.max(max, c.seq), 0) + 1;
      collection = {
        collectionId: newId(),
        name: target.name.trim() || fileName,
        sourceFiles: [fileName],
        createdAt: now,
        updatedAt: now,
        seq,
      };
    } else {
      const found = await collections.get(target.collectionId);
      if (!found) throw new Error('Collection introuvable : import annulé.');
      collection = { ...found, sourceFiles: [...found.sourceFiles, fileName], updatedAt: now };
      existing = await cards.index('byCollection').getAll(target.collectionId);
    }

    // Lot 3B : fusions de libellés mémorisées, relues dans la transaction (sans effet si l'aperçu les a déjà appliquées)
    const rulesRec = await tx.objectStore('settings').get(LABEL_RULES_KEY);
    const rules = Array.isArray(rulesRec?.value) ? (rulesRec.value as LabelRule[]) : [];
    const plan = planImport(applyRulesToDrafts(drafts, rules).drafts, existing);
    const ops: Promise<unknown>[] = [guard(collections.put(collection))];
    for (const d of plan.toAdd) {
      ops.push(guard(cards.add(draftToCard(d, collection.collectionId, newId(), fileName, now, now))));
    }
    // v1.3 (lot B) : chaque carte modifiée est classée et traitée automatiquement (voir applyChange)
    const states = tx.objectStore('reviewStates');
    const log = tx.objectStore('reviewLog');
    for (const u of plan.toUpdate) {
      // cardId et date de création conservés : la progression future reste attachée à la carte
      const historyFrom = await applyChange(states, log, u.existing, u.change, now, today);
      if (u.change === 'different') replaced++;
      if (u.change === 'reworded') toVerify++;
      const updatedCard = draftToCard(u.draft, collection.collectionId, u.existing.cardId, fileName, u.existing.createdAt, now);
      ops.push(guard(cards.put(historyFrom ? { ...updatedCard, historyFrom } : updatedCard)));
    }
    await Promise.all([...ops, tx.done]);
    return {
      collectionId: collection.collectionId,
      added: plan.toAdd.length,
      updated: plan.toUpdate.length,
      unchanged: plan.unchanged,
      keptAbsent: plan.keptAbsent,
      plan,
      replaced,
      toVerify,
    };
  } catch (err) {
    tx.done.catch(() => undefined); // évite une promesse rejetée non gérée
    try {
      tx.abort();
    } catch {
      // transaction déjà terminée ou annulée
    }
    if ((err as { name?: string } | null)?.name === 'ConstraintError') {
      throw new Error('Conflit d’identifiant dans la collection (deux cartes avec le même ID source). Import annulé, aucune donnée modifiée.');
    }
    throw err;
  }
}

// ---------- Sessions de test ----------

/** Écriture inconditionnelle (création, outils et tests). Le déroulement d'un test utilise saveSessionTransition. */
export async function saveSession(db: DB, s: TestSession): Promise<void> {
  await db.put('sessions', stripUndefined(s));
}

/** La session enregistrée a changé depuis sa lecture (autre onglet) : l'écriture est refusée. */
export class StaleSessionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StaleSessionError';
  }
}

export function sessionRevision(s: Pick<TestSession, 'revision'>): number {
  return s.revision ?? 0;
}

/**
 * Enregistre une transition de test de façon CONDITIONNELLE (v1.1.1, concurrence entre onglets).
 * Dans une transaction lecture/écriture, l'écriture n'a lieu que si la base contient encore la session
 * « en cours » à la révision de départ (`next.revision - 1`). Sinon StaleSessionError, et rien n'est écrit :
 * une copie périmée ne peut ni réactiver une session abandonnée, ni écraser des réponses plus récentes.
 */
export async function saveSessionTransition(db: DB, next: TestSession): Promise<void> {
  const expected = sessionRevision(next) - 1;
  const tx = db.transaction('sessions', 'readwrite');
  try {
    const stored = await tx.store.get(next.sessionId);
    if (!stored) throw new StaleSessionError("Ce test n'existe plus.");
    if (stored.status === 'abandoned') {
      throw new StaleSessionError('Ce test a été remplacé par un nouveau test, peut-être dans un autre onglet.');
    }
    if (stored.status !== 'in_progress') throw new StaleSessionError('Ce test a déjà été terminé, peut-être dans un autre onglet.');
    if (sessionRevision(stored) !== expected) throw new StaleSessionError('Ce test a été modifié dans un autre onglet.');
    await Promise.all([tx.store.put(stripUndefined(next)), tx.done]);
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

export async function getSession(db: DB, id: string): Promise<TestSession | undefined> {
  return db.get('sessions', id);
}

export async function getInProgressSessions(db: DB): Promise<TestSession[]> {
  const list = await db.getAllFromIndex('sessions', 'byStatus', 'in_progress');
  return list.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
}

/** Lot 3B : toutes les séances (statistiques). */
export async function listAllSessions(db: DB): Promise<TestSession[]> {
  return db.getAll('sessions');
}

export async function listFinishedSessions(db: DB, limit = 20): Promise<TestSession[]> {
  const list = await db.getAllFromIndex('sessions', 'byStatus', 'finished');
  return list.sort((a, b) => ((a.finishedAt ?? '') < (b.finishedAt ?? '') ? 1 : -1)).slice(0, limit);
}

/** Magasin « sessions » ouvert en écriture, quelle que soit la transaction qui le porte */
interface SessionStore {
  index(name: 'byStatus'): { getAll(query: string): Promise<TestSession[]> };
  put(value: TestSession): Promise<unknown>;
  add(value: TestSession): Promise<unknown>;
}

/**
 * Dans la transaction fournie : abandonne les sessions en cours (révision + 1) et ajoute la nouvelle.
 * `add` (et non put) : échoue si l'identifiant existe déjà, au lieu d'écraser une autre session.
 */
async function abandonRunningAndAdd(store: SessionStore, session: TestSession, now: string) {
  const running = await store.index('byStatus').getAll('in_progress');
  // La révision change aussi : une copie de ces sessions restée ouverte ailleurs ne pourra plus être enregistrée
  const ops: Promise<unknown>[] = running.map((s) => guard(store.put({ ...s, status: 'abandoned', updatedAt: now, revision: sessionRevision(s) + 1 })));
  ops.push(guard(store.add(stripUndefined(session))));
  return { ops, abandoned: running.length };
}

/**
 * Lance un nouveau test (correctif B2, v1.1) : dans UNE seule transaction, marque les sessions en cours
 * comme abandonnées et ajoute la nouvelle. Si l'ajout échoue, la transaction est annulée et
 * les anciennes sessions restent « en cours », avec leurs réponses.
 * Renvoie le nombre de sessions abandonnées.
 */
export async function startNewSession(
  db: DB,
  session: TestSession,
  now: string = new Date().toISOString(),
  /**
   * v0.2.2 (I2) : séances en cours dont le remplacement a été confirmé. Si fourni et que les séances en cours
   * ont changé depuis (autre onglet), SessionConflictError et rien n'est écrit. Non fourni : remplacement direct
   * (usage interne et tests).
   */
  confirmedReplace?: readonly string[],
): Promise<number> {
  if (session.status !== 'in_progress') throw new Error('La nouvelle session doit être « en cours ».');
  const tx = db.transaction('sessions', 'readwrite');
  try {
    if (confirmedReplace) {
      const running = await tx.store.index('byStatus').getAll('in_progress');
      if (!sameRunning(running, confirmedReplace)) throw new SessionConflictError(running.map(runningInfo));
    }
    const { ops, abandoned } = await abandonRunningAndAdd(tx.store, session, now);
    await Promise.all([...ops, tx.done]);
    return abandoned;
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

// ---------- Révision programmée (lot 2) ----------

export async function loadReviewStates(db: DB): Promise<Map<string, ReviewState>> {
  const all = await db.getAll('reviewStates');
  return new Map(all.map((s) => [s.cardId, s]));
}

export async function getReviewState(db: DB, cardId: string): Promise<ReviewState | undefined> {
  return db.get('reviewStates', cardId);
}

export async function getReviewLogForCard(db: DB, cardId: string): Promise<ReviewLogEntry[]> {
  const list = await db.getAllFromIndex('reviewLog', 'byCard', cardId);
  // Ordre chronologique ; à horodatage égal, le premier passage précède sa reprise
  return list.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : Number(a.repeat) - Number(b.repeat)));
}

/**
 * v1.3 : données du jour pour composer une séance (historique du jour, réponses de test libre) et contexte
 * correspondant. Le temps du jour est lu par l'appelant (réglage `dailyMinutes`).
 */
export async function loadDayContext(db: DB, today: string, dailyMinutes: number, states: ReadonlyMap<string, ReviewState>): Promise<DayContext> {
  const tx = db.transaction('reviewLog');
  const [dayLog, libre] = await Promise.all([tx.store.index('byDay').getAll(today), tx.store.index('byMode').getAll('libre')]);
  return dayContext(dailyMinutes, dayLog, libre, (id) => states.has(id), today);
}

/** Ancien réglage « Nouvelles cartes par jour » (jusqu'à la 1.2) : n'est plus lu depuis la v1.3, valeur conservée. */
export const NEW_PER_DAY_KEY = 'newCardsPerDay';
/** Lot 4 : date de la dernière sauvegarde exportée depuis cet appareil */
export const LAST_BACKUP_KEY = 'lastBackupAt';

/** v1.3 : temps de révision par jour choisi par l'utilisateur ; null s'il n'a jamais été choisi. */
export async function getDailyMinutes(db: DB): Promise<number | null> {
  return parseDailyMinutes(await getSetting<unknown>(db, DAILY_MINUTES_KEY, null));
}

export async function setDailyMinutes(db: DB, n: number): Promise<void> {
  const e = dailyMinutesError(n);
  if (e) throw new Error(e);
  await setSetting(db, DAILY_MINUTES_KEY, n);
}

interface RatedEntry {
  cardId: string;
  rating: NonNullable<ReturnType<typeof ratingOf>>;
  correct?: boolean;
  repeat: boolean;
}

/** Évaluations présentes dans `next` mais pas encore dans `stored` (en pratique : au plus une par transition). */
export function newlyRated(stored: TestSession, next: TestSession): RatedEntry[] {
  const out: RatedEntry[] = [];
  for (const id of next.cardIds) {
    const a = next.answers[id];
    const r = ratingOf(a);
    if (r && !ratingOf(stored.answers[id])) out.push({ cardId: id, rating: r, correct: a?.kind === 'mcq' ? a.correct : undefined, repeat: false });
  }
  for (const id of next.repeatIds ?? []) {
    const a = next.repeatAnswers?.[id];
    const r = ratingOf(a);
    if (r && !ratingOf(stored.repeatAnswers?.[id])) out.push({ cardId: id, rating: r, correct: a?.kind === 'mcq' ? a.correct : undefined, repeat: true });
  }
  return out;
}

/** v1.2 : signal d'une réponse de test libre (QCM répondu, ou question ouverte autoévaluée) ; rien sinon. */
export function freeSignalOf(a: AnswerRecord | undefined): FreeSignal | undefined {
  if (!a || a.kind === 'deferred') return undefined;
  return a.kind === 'mcq' ? { kind: 'mcq', correct: a.correct } : { kind: 'open', rating: a.selfEval };
}

/** v1.2 : réponses de test libre présentes dans `next` mais pas encore dans `stored`. */
export function newlyAnswered(stored: TestSession, next: TestSession): { cardId: string; signal: FreeSignal }[] {
  const out: { cardId: string; signal: FreeSignal }[] = [];
  for (const id of next.cardIds) {
    const sig = freeSignalOf(next.answers[id]);
    if (sig && !freeSignalOf(stored.answers[id])) out.push({ cardId: id, signal: sig });
  }
  return out;
}

/**
 * Enregistre une transition de RÉVISION PROGRAMMÉE (lot 2) ou, depuis la v1.2, de TEST LIBRE, dans UNE transaction :
 *  - mêmes contrôles que saveSessionTransition (session en cours, révision attendue, sinon StaleSessionError) ;
 *  - révision : pour chaque nouvelle évaluation du premier passage, nouvel état calculé à partir de l'état EN BASE
 *    (applyRevision, puis décision d'accélération à la deuxième bonne réponse de suite, v1.3) + ligne d'historique ;
 *    reprise de fin de séance : ligne d'historique seulement ;
 *  - test libre : pour chaque nouvelle réponse, applyFreeTest ; si elle a un effet, nouvel état + ligne d'historique
 *    marquée « libre » ; sinon (v1.3) ligne d'historique « libre » sans effet, qui compte pour la maîtrise de la notion ;
 *  - v1.3 : chaque ligne porte la notion de la carte (`unit`) ; le résultat d'une carte marquée par l'accélération
 *    alimente le contrôle automatique (réglage accelOutcomes) ;
 *  - v1.3 (correction B1) : une révision est ajustée au temps encore disponible aujourd'hui (fitToToday), d'après le
 *    temps du jour et les passages déjà enregistrés aujourd'hui, ceux de cette transition compris. La séance
 *    enregistrée, éventuellement raccourcie, est renvoyée : l'écran l'adopte (SessionController).
 * Tout ou rien : la session, l'état et l'historique ne peuvent pas diverger. Une réponse n'est comparée qu'à la
 * session enregistrée : une reprise, un rechargement ou un autre onglet ne peuvent pas l'appliquer deux fois.
 * Une carte supprimée entre-temps n'obtient pas d'état (pas d'orphelin).
 */
export async function saveEvaluatedTransition(db: DB, next: TestSession, today: string, nowIso: string = new Date().toISOString()): Promise<TestSession> {
  const rev = next.mode === 'revision';
  const expected = sessionRevision(next) - 1;
  const tx = db.transaction(['sessions', 'reviewStates', 'reviewLog', 'cards', 'settings'], 'readwrite');
  // Lectures après les premières écritures (B1, I4) : une annulation peut survenir avant l'attente finale
  tx.done.catch(() => undefined);
  try {
    const sessions = tx.objectStore('sessions');
    const stored = await sessions.get(next.sessionId);
    // Messages identiques à ceux de saveSessionTransition (test libre) et de la révision du lot 2
    if (!stored) throw new StaleSessionError(rev ? "Cette révision n'existe plus." : "Ce test n'existe plus.");
    if (stored.status === 'abandoned') {
      throw new StaleSessionError(
        rev ? 'Cette révision a été remplacée par une autre séance, peut-être dans un autre onglet.' : 'Ce test a été remplacé par un nouveau test, peut-être dans un autre onglet.',
      );
    }
    if (stored.status !== 'in_progress')
      throw new StaleSessionError(rev ? 'Cette révision a déjà été terminée, peut-être dans un autre onglet.' : 'Ce test a déjà été terminé, peut-être dans un autre onglet.');
    if (sessionRevision(stored) !== expected)
      throw new StaleSessionError(rev ? 'Cette révision a été modifiée dans un autre onglet.' : 'Ce test a été modifié dans un autre onglet.');

    const states = tx.objectStore('reviewStates');
    const log = tx.objectStore('reviewLog');
    const cards = tx.objectStore('cards');
    const settings = tx.objectStore('settings');
    const ops: Promise<unknown>[] = [];
    const entryOf = (
      cardId: string,
      rating: Rating,
      correct: boolean | undefined,
      repeat: boolean,
      prev: ReviewState | undefined,
      after: ReviewState | undefined,
      extra: { unit?: string; noEffect?: boolean; accel?: AccelMark; question?: string } = {},
    ): ReviewLogEntry => ({
      logId: newId(),
      cardId,
      sessionId: next.sessionId,
      at: nowIso,
      day: today,
      rating,
      repeat,
      ...(next.mode === 'libre' ? { mode: 'libre' as const } : {}),
      ...(correct !== undefined ? { correct } : {}),
      ...(prev ? { previousDueDay: prev.dueDay } : {}),
      intervalDays: after?.intervalDays ?? 0,
      dueDay: after?.dueDay ?? today,
      ...(extra.unit !== undefined ? { unit: extra.unit } : {}),
      ...(extra.noEffect ? { noEffect: true as const } : {}),
      ...(extra.accel !== undefined ? { accel: extra.accel } : {}),
      ...(extra.question !== undefined ? { questionFrom: extra.question } : {}),
    });
    // Contrôle automatique de l'accélération : lu au premier besoin, écrit une fois en fin de transition
    let samples: AccelSamples | null = null;
    let samplesChanged = false;
    const loadSamples = async () => (samples ??= parseSamples((await settings.get(ACCEL_OUTCOMES_KEY))?.value));
    const record = async (prev: ReviewState | undefined, after: ReviewState | undefined, rating: Rating) => {
      const o = outcomeOf(prev, after, rating, today);
      if (!o) return;
      samples = pushOutcome(await loadSamples(), o);
      samplesChanged = true;
    };
    /** Maîtrise de la notion d'une carte (corrections B2 et I4, voir notionHistories) */
    const levelOf = async (card: Card): Promise<NotionLevel> => {
      if (!card.notion || !card.notion.trim()) return 'none';
      return notionLevel(notionEvidence(await notionHistories(cards, log, card)));
    };

    if (next.mode === 'revision') {
      for (const r of newlyRated(stored, next)) {
        const prev = await states.get(r.cardId);
        const card = await cards.get(r.cardId);
        const unit = card?.pathKey;
        const question = card?.historyFrom;
        if (r.repeat) {
          ops.push(guard(log.add(entryOf(r.cardId, r.rating, r.correct, true, prev, prev, { unit, question }))));
          continue;
        }
        let after = applyRevision(prev, r.cardId, r.rating, today, nowIso);
        let accel: AccelMark | undefined;
        if (card && (r.rating === 'good' || r.rating === 'easy')) {
          const own = individualHistory(await log.index('byCard').getAll(r.cardId), card.historyFrom);
          // Point de décision : première série de deux bonnes réponses (I2) ; carte jamais révisée réussie en test libre (I3)
          const seeded = !prev && freeTestInfo(own, () => false, today).successBefore.has(r.cardId);
          if (seeded) after = asSecondSuccess(after, r.rating, today);
          if (seeded || (prev && isFirstSeries(own, r.rating, today))) {
            after = applyDecision(after, r.rating, chooseTarget(await levelOf(card), await loadSamples(), r.cardId, today), today);
            accel = after.accel;
          }
        }
        await record(prev, after, r.rating);
        if (card) ops.push(guard(states.put(after)));
        ops.push(guard(log.add(entryOf(r.cardId, r.rating, r.correct, false, prev, after, { unit, accel, question }))));
      }
    } else {
      for (const r of newlyAnswered(stored, next)) {
        const card = await cards.get(r.cardId);
        if (!card) continue;
        const prev = await states.get(r.cardId);
        const correct = r.signal.kind === 'mcq' ? r.signal.correct : undefined;
        const after = applyFreeTest(prev, r.cardId, r.signal, today, nowIso);
        if (!after) {
          // v1.3 : sans effet sur l'état, mais historisée (maîtrise de la notion, carte ratée prioritaire)
          const rating: Rating = r.signal.kind === 'mcq' ? (r.signal.correct ? 'good' : 'again') : r.signal.rating;
          ops.push(guard(log.add(entryOf(r.cardId, rating, correct, false, prev, prev, { unit: card.pathKey, noEffect: true, question: card.historyFrom }))));
          continue;
        }
        await record(prev, after, after.lastRating);
        ops.push(guard(states.put(after)));
        ops.push(guard(log.add(entryOf(r.cardId, after.lastRating, correct, false, prev, after, { unit: card.pathKey, question: card.historyFrom }))));
      }
    }
    if (samplesChanged) ops.push(guard(settings.put({ key: ACCEL_OUTCOMES_KEY, value: samples })));
    let saved = next;
    if (next.mode === 'revision') {
      // B1 : passages du jour (lignes déjà en base, plus celles de cette transition) et temps du jour
      const minutes = parseDailyMinutes((await settings.get(DAILY_MINUTES_KEY))?.value);
      if (minutes !== null) {
        const used = passagesFromLog(await log.index('byDay').getAll(today), today);
        saved = fitToToday(next, minutes - used, nowIso);
      }
    }
    ops.push(guard(sessions.put(stripUndefined(saved))));
    await Promise.all([...ops, tx.done]);
    return saved;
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

/**
 * v1.3 (corrections B2 et I4) : historiques qui servent de preuves pour la notion d'une carte, groupés par question.
 *  - Cartes actuellement classées dans la notion, sauf la carte évaluée : leur historique individuel (après
 *    Card.historyFrom), où qu'il ait été enregistré. Une carte reclassée compte pour sa notion actuelle seulement.
 *  - Évaluations enregistrées sous cette notion (champ `unit`) d'une question qui n'y figure plus : carte supprimée
 *    (seule ou avec sa collection), ou question remplacée d'une carte (y compris de la carte évaluée), chaque question
 *    formant son propre groupe (ReviewLogEntry.questionFrom), même après plusieurs remplacements.
 * Aucune évaluation n'est comptée deux fois. Les lignes anciennes sans notion connue ne sont pas utilisées.
 */
export async function notionHistories(
  cards: { get(id: string): Promise<Card | undefined>; index(name: 'byPath'): { getAll(q: IDBKeyRange): Promise<Card[]> } },
  log: { index(name: 'byCard' | 'byUnit'): { getAll(q: string): Promise<ReviewLogEntry[]> } },
  card: Pick<Card, 'cardId' | 'pathKey'>,
): Promise<{ cardId: string; entries: HistoryEntry[] }[]> {
  const members = await cards.index('byPath').getAll(IDBKeyRange.only(card.pathKey));
  const known = new Map<string, Card | null>(members.map((m) => [m.cardId, m]));
  const groups: { cardId: string; entries: HistoryEntry[] }[] = [];
  for (const m of members) {
    if (m.cardId === card.cardId) continue;
    groups.push({ cardId: m.cardId, entries: individualHistory(await log.index('byCard').getAll(m.cardId), m.historyFrom) });
  }
  const gone = new Map<string, HistoryEntry[]>();
  for (const e of await log.index('byUnit').getAll(card.pathKey)) {
    let c = known.get(e.cardId);
    if (c === undefined) {
      c = (await cards.get(e.cardId)) ?? null;
      known.set(e.cardId, c);
    }
    if (c !== null && sameQuestion(e, c.historyFrom)) continue;
    // Une question par groupe : chaque question remplacée garde ses propres preuves (lot B, questionFrom)
    const k = `${e.cardId}|${e.questionFrom ?? 'origine'}`;
    const list = gone.get(k);
    if (list) list.push(e);
    else gone.set(k, [e]);
  }
  for (const [cardId, entries] of gone) groups.push({ cardId, entries });
  return groups;
}

/** Révision programmée (lot 2) : alias conservé de saveEvaluatedTransition. */
export async function saveRevisionTransition(db: DB, next: TestSession, today: string, nowIso: string = new Date().toISOString()): Promise<TestSession> {
  if (next.mode !== 'revision') throw new Error('Seule une révision programmée modifie les échéances par cette fonction.');
  return saveEvaluatedTransition(db, next, today, nowIso);
}

/**
 * v1.3 (correction B1) : relit une séance avant de la reprendre et, s'il s'agit d'une révision en cours, l'ajuste au
 * temps encore disponible aujourd'hui (séance de la 1.2.0, passage de minuit, temps modifié, séance interrompue).
 * Écriture conditionnelle (révision attendue), seulement si la séance change. Renvoie la séance à afficher.
 */
export async function refitRevisionSession(db: DB, sessionId: string, today: string, nowIso: string = new Date().toISOString()): Promise<TestSession | undefined> {
  const tx = db.transaction(['sessions', 'reviewLog', 'settings'], 'readwrite');
  tx.done.catch(() => undefined);
  try {
    const sessions = tx.objectStore('sessions');
    const stored = await sessions.get(sessionId);
    if (!stored || stored.mode !== 'revision' || stored.status !== 'in_progress') {
      await tx.done;
      return stored;
    }
    const minutes = parseDailyMinutes((await tx.objectStore('settings').get(DAILY_MINUTES_KEY))?.value);
    const used = passagesFromLog(await tx.objectStore('reviewLog').index('byDay').getAll(today), today);
    const fitted = minutes === null ? stored : fitToToday(stored, minutes - used, nowIso);
    if (fitted === stored) {
      await tx.done;
      return stored;
    }
    const saved = { ...fitted, revision: sessionRevision(stored) + 1 };
    await Promise.all([sessions.put(stripUndefined(saved)), tx.done]);
    return saved;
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

/** Séance en cours, telle que présentée à l'utilisatrice avant confirmation de son remplacement */
export interface RunningSessionInfo {
  sessionId: string;
  scopeLabel: string;
  mode: TestSession['mode'];
}

/**
 * v0.2.2 (I2) : une séance est devenue active depuis que l'utilisatrice a été consultée (autre onglet).
 * Rien n'a été écrit ; il faut lui redemander de confirmer le remplacement de `running`.
 */
export class SessionConflictError extends Error {
  constructor(public readonly running: RunningSessionInfo[]) {
    super('Une autre séance a été lancée entre-temps.');
    this.name = 'SessionConflictError';
  }
}

const runningInfo = (s: TestSession): RunningSessionInfo => ({ sessionId: s.sessionId, scopeLabel: s.scopeLabel, mode: s.mode });

/**
 * Vrai si les séances en cours sont exactement celles dont le remplacement a été confirmé.
 * Comparaison par identité de séance : la progression d'une séance confirmée dans un autre onglet ne change pas
 * l'objet du consentement (ses réponses restent conservées quand elle est abandonnée).
 */
function sameRunning(running: TestSession[], confirmed: readonly string[]): boolean {
  const a = new Set(running.map((s) => s.sessionId));
  const b = new Set(confirmed);
  return a.size === b.size && [...a].every((id) => b.has(id));
}

export type ReviewLaunchResult =
  | { status: 'started'; session: TestSession; abandoned: number }
  /** La sélection affichée n'est plus valable : rien n'a été écrit, l'aperçu doit être actualisé */
  | { status: 'changed'; plan: ReviewPlan; reason: string }
  | { status: 'empty'; plan: ReviewPlan }
  /** v0.2.2 : des séances non confirmées sont en cours ; rien n'a été écrit, une nouvelle confirmation est requise */
  | { status: 'conflict'; running: RunningSessionInfo[] };

/**
 * Cartes d'un niveau d'après l'état ACTUEL de la base (v0.2.2, I1), dans l'ordre de la bibliothèque :
 * index `byPath` (clé exacte + intervalle des descendants), classement relu sur chaque carte.
 * Les cartes reclassées ailleurs en sont exclues, les cartes ajoutées au niveau y figurent.
 */
async function scopedMetasInTx(
  cards: { getAll(): Promise<Card[]>; index(name: 'byPath'): { getAll(query: IDBKeyRange): Promise<Card[]> } },
  collections: { getAll(): Promise<Collection[]> },
  nodeId: string,
): Promise<CardMeta[]> {
  let found: Card[];
  if (nodeId === ROOT_ID) {
    found = await cards.getAll();
  } else {
    const b = scopeKeyBounds(nodeId);
    const idx = cards.index('byPath');
    const [exact, below] = await Promise.all([idx.getAll(IDBKeyRange.only(b.exact)), idx.getAll(IDBKeyRange.bound(b.lower, b.upper))]);
    found = exact.concat(below);
  }
  const seq = new Map((await collections.getAll()).map((c) => [c.collectionId, c.seq]));
  return sortLibraryOrder(found.map(toMeta), seq);
}

/**
 * Lance une séance de révision en REVALIDANT, dans la transaction qui la crée (v0.2.1, complété en v0.2.2) :
 *  - le périmètre, reconstruit depuis la base (classement actuel des cartes, cartes ajoutées ou retirées) ;
 *  - les états de mémorisation, l'historique du jour (minutes déjà utilisées, v1.3), les réponses de test libre,
 *    le temps de révision par jour, la date ;
 *  - les séances en cours : elles doivent être exactement celles dont l'utilisatrice a confirmé le remplacement
 *    (`confirmedReplace`, liste vide si elle n'en a vu aucune), sinon 'conflict'.
 * Résultats sans écriture : 'conflict', 'changed' (file différente de `expectedQueue`), 'empty'.
 * Sinon : abandon des séances confirmées et création de la nouvelle séance, atomiquement.
 * IndexedDB exécute l'une après l'autre les transactions d'écriture qui se recouvrent.
 */
export async function startReviewSession(
  db: DB,
  req: {
    nodeId: string;
    /** v1.1.0 : révision personnalisée sur plusieurs niveaux (sinon : le niveau `nodeId`) */
    scope?: Extract<ScopeSpec, { kind: 'node' | 'multi' }>;
    scopeLabel: string;
    expectedQueue: readonly string[];
    /** Identifiants des séances en cours dont le remplacement a été confirmé */
    confirmedReplace: readonly string[];
    today: string;
    now?: string;
  },
): Promise<ReviewLaunchResult> {
  const now = req.now ?? new Date().toISOString();
  const tx = db.transaction(['sessions', 'reviewStates', 'reviewLog', 'settings', 'cards', 'collections'], 'readwrite');
  try {
    const sessions = tx.objectStore('sessions');
    const running = await sessions.index('byStatus').getAll('in_progress');
    if (!sameRunning(running, req.confirmedReplace)) {
      await tx.done;
      return { status: 'conflict', running: running.map(runningInfo) };
    }

    const scope = req.scope ?? { kind: 'node' as const, nodeId: req.nodeId };
    const [inScope, stateList, dayLog, minutesRec, studiedRec, rulesRec, libre] = await Promise.all([
      scope.kind === 'node'
        ? scopedMetasInTx(tx.objectStore('cards'), tx.objectStore('collections'), scope.nodeId)
        : scopedMetasInTx(tx.objectStore('cards'), tx.objectStore('collections'), ROOT_ID).then((all) =>
            all.filter((m) => scope.nodeIds.some((id) => pathInScope(pathKeyOf(m), id))),
          ),
      tx.objectStore('reviewStates').getAll(),
      tx.objectStore('reviewLog').index('byDay').getAll(req.today),
      tx.objectStore('settings').get(DAILY_MINUTES_KEY),
      tx.objectStore('settings').get(STUDIED_KEY),
      tx.objectStore('settings').get(LABEL_RULES_KEY),
      tx.objectStore('reviewLog').index('byMode').getAll('libre'),
    ]);
    const states = new Map(stateList.map((st) => [st.cardId, st]));
    // v1.1.0 : seules les cartes du programme étudié sont éligibles (relu dans la transaction, comme le reste)
    const rules = Array.isArray(rulesRec?.value) ? (rulesRec.value as LabelRule[]) : [];
    let reviewed = (id: string) => states.has(id);
    if (!parseStudied(studiedRec?.value)) {
      const logged = new Set((await tx.objectStore('reviewLog').getAll()).map((l) => l.cardId));
      reviewed = (id: string) => states.has(id) || logged.has(id);
    }
    const scoped = studiedMetas(inScope, effectiveStudied(studiedRec?.value, inScope, reviewed, rules));
    // v1.3 : séance réglée sur le temps du jour (la question du temps est posée avant tout accès aux révisions)
    const dailyMinutes = parseDailyMinutes(minutesRec?.value);
    if (dailyMinutes === null) throw new Error("Le temps de révision par jour n'est pas encore choisi.");
    const plan = planDay(scoped, states, req.today, dayContext(dailyMinutes, dayLog, libre, (id) => states.has(id), req.today));

    if (!sameQueue(plan.queue, req.expectedQueue)) {
      await tx.done;
      const reason =
        plan.queue.length !== req.expectedQueue.length
          ? `la séance compte maintenant ${plan.queue.length} carte(s) au lieu de ${req.expectedQueue.length}`
          : 'les cartes à réviser ont changé';
      return { status: 'changed', plan, reason };
    }
    if (plan.queue.length === 0) {
      await tx.done;
      return { status: 'empty', plan };
    }
    const created = createSession(
      scope,
      `Révision — ${req.scopeLabel}`,
      // v1.2 : chronomètre automatique, 1 minute par carte prévue (non bloquant, pause possible)
      { count: null, format: 'all', order: 'library', timer: { mode: 'elapsed', budgetSec: plan.queue.length * 60 } },
      plan.queue,
      now,
      'revision',
    );
    // v1.3 : la séance reste dans le temps du jour (voir TestSession.fit et fitToToday)
    const session: TestSession = { ...created, fit: plan.protect.length ? { protect: plan.protect } : {} };
    const { ops, abandoned } = await abandonRunningAndAdd(sessions, session, now);
    await Promise.all([...ops, tx.done]);
    return { status: 'started', session, abandoned };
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

// ---------- Lot 3B : fusion explicite des libellés ----------

export type MergeResult =
  | { status: 'merged'; updated: number; rules: LabelRule[] }
  /** Les cartes concernées ne sont plus celles de l'aperçu (autre onglet, import…) : rien n'a été écrit */
  | { status: 'changed'; counts: Record<string, number> };

/** Cartes d'un niveau parent dont le libellé du type `level`, juste sous ce parent, figure dans `labels`. */
function mergeTarget(card: Card, parentId: string, level: LabelLevel, labels: ReadonlySet<string>): boolean {
  const segs = segmentsOf(card);
  const depth = nodeDepth(parentId);
  const seg = segs[depth];
  if (!seg || seg.kind !== level || !labels.has(seg.label)) return false;
  return depth === 0 || nodeIdFor(segs.slice(0, depth)) === parentId;
}

/** Notion d'une ligne d'historique après une fusion de libellés (inchangée si la fusion ne la concerne pas). */
function movedUnit(unit: string, rules: readonly LabelRule[]): string {
  const c: { matiere: string; theme?: string; lecon?: string; notion?: string } = { matiere: '' };
  for (const seg of segmentsOfNodeId(unit)) c[seg.kind] = seg.label;
  const moved = applyLabelRules(c, rules);
  return moved === c ? unit : pathKeyOf(moved);
}

/**
 * Fusionne, sous le niveau `parentId`, les libellés `from` (type `level`) en `to`, en UNE transaction :
 *  - revalidation : nombre de cartes par libellé identique à l'aperçu (`expectedCounts`), sinon 'changed' sans écriture ;
 *  - chaque carte concernée change de classement (chemin et empreinte recalculés) ; identifiant, collection,
 *    provenance, état de mémorisation et historique inchangés, sauf la notion des lignes d'historique (champ `unit`,
 *    v1.3), qui suit la fusion, y compris pour les cartes supprimées ;
 *  - la fusion est mémorisée (règles appliquées aux importations suivantes).
 * Jamais déclenchée automatiquement : seulement sur confirmation explicite de l'utilisatrice.
 */
export async function mergeLabels(
  db: DB,
  req: { parentId: string; level: LabelLevel; from: string[]; to: string; expectedCounts: Record<string, number>; now?: string },
): Promise<MergeResult> {
  const now = req.now ?? new Date().toISOString();
  const to = req.to.replace(/\s+/g, ' ').trim();
  if (!to) throw new Error('Le libellé cible est vide.');
  const from = [...new Set(req.from)];
  if (from.length === 0 || from.every((f) => f === to)) throw new Error('Aucun libellé à remplacer.');
  if (req.level === 'matiere' ? req.parentId !== ROOT_ID : req.parentId === ROOT_ID) throw new Error('Niveau parent incohérent.');
  const labels = new Set(from);
  const tx = db.transaction(['cards', 'settings', 'reviewLog'], 'readwrite');
  try {
    const cards = tx.objectStore('cards');
    let candidates: Card[];
    if (req.parentId === ROOT_ID) candidates = await cards.getAll();
    else {
      const b = scopeKeyBounds(req.parentId);
      const idx = cards.index('byPath');
      candidates = await idx.getAll(IDBKeyRange.bound(b.lower, b.upper));
    }
    const affected = candidates.filter((c) => mergeTarget(c, req.parentId, req.level, labels));
    const counts: Record<string, number> = Object.fromEntries(from.map((f) => [f, 0]));
    for (const c of affected) {
      const l = segmentsOf(c)[nodeDepth(req.parentId)]!.label;
      counts[l] = (counts[l] ?? 0) + 1;
    }
    const expected = Object.fromEntries(from.map((f) => [f, req.expectedCounts[f] ?? 0]));
    if (from.some((f) => counts[f] !== expected[f])) {
      await tx.done;
      return { status: 'changed', counts };
    }
    const settings = tx.objectStore('settings');
    const rec = await settings.get(LABEL_RULES_KEY);
    const rules = addMergeRules(Array.isArray(rec?.value) ? (rec.value as LabelRule[]) : [], {
      level: req.level,
      parentId: req.parentId,
      from,
      to,
      at: now,
    });
    const single: LabelRule[] = from.filter((f) => f !== to).map((f) => ({ level: req.level, parentId: req.parentId, from: f, to, at: now }));
    const ops: Promise<unknown>[] = [guard(settings.put({ key: LABEL_RULES_KEY, value: rules }))];
    let updated = 0;
    for (const c of affected) {
      const moved = applyLabelRules(c, single);
      if (moved === c) continue;
      const { contentHash: _h, pathKey: _p, ...rest } = moved;
      ops.push(guard(cards.put({ ...rest, pathKey: pathKeyOf(moved), contentHash: computeContentHash(moved), updatedAt: now, editedAt: now })));
      updated++;
    }
    // v1.3 (I4) : les évaluations enregistrées sous un libellé fusionné suivent la fusion (champ `unit` seulement),
    // y compris celles des cartes supprimées : la notion fusionnée garde toutes ses preuves
    const logStore = tx.objectStore('reviewLog');
    const range = req.parentId === ROOT_ID ? undefined : IDBKeyRange.bound(scopeKeyBounds(req.parentId).lower, scopeKeyBounds(req.parentId).upper);
    for (const e of await logStore.index('byUnit').getAll(range)) {
      const unit = movedUnit(e.unit!, single);
      if (unit !== e.unit) ops.push(guard(logStore.put({ ...e, unit })));
    }
    await Promise.all([...ops, tx.done]);
    return { status: 'merged', updated, rules };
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

/** Fusions mémorisées (appliquées aux importations). */
export async function getLabelRules(db: DB): Promise<LabelRule[]> {
  const v = await getSetting<unknown>(db, LABEL_RULES_KEY, []);
  return Array.isArray(v) ? (v as LabelRule[]) : [];
}

/** Retire une fusion mémorisée : seules les importations futures sont concernées, les cartes ne changent pas. */
export async function forgetLabelRule(db: DB, rule: Pick<LabelRule, 'level' | 'parentId' | 'from'>): Promise<void> {
  const tx = db.transaction('settings', 'readwrite');
  const rec = await tx.store.get(LABEL_RULES_KEY);
  const rules = (Array.isArray(rec?.value) ? (rec.value as LabelRule[]) : []).filter(
    (r) => !(r.level === rule.level && r.parentId === rule.parentId && r.from === rule.from),
  );
  await Promise.all([tx.store.put({ key: LABEL_RULES_KEY, value: rules }), tx.done]);
}

// ---------- Test libre : lancement revalidé (v0.3.0-a1, I2) ----------

export type TestLaunchResult =
  /** `session` : la séance enregistrée (avec son échéance absolue si elle est à temps limité, v0.3.0-a2) */
  | { status: 'started'; abandoned: number; session: TestSession }
  /** Les cartes éligibles ne sont plus celles de l'aperçu (autre onglet, import…) : rien n'a été écrit */
  | { status: 'changed'; eligibleCount: number; expectedCount: number; reason: string }
  /** Des séances non confirmées sont en cours : rien n'a été écrit, une nouvelle confirmation est requise */
  | { status: 'conflict'; running: RunningSessionInfo[] };

/**
 * Lance un test libre en REVALIDANT, dans la transaction qui le crée, la sélection présentée à l'utilisatrice :
 *  - périmètre reconstruit depuis les cartes actuelles (classement relu, cartes ajoutées, modifiées ou supprimées) ;
 *  - filtres (format, difficulté, type, statut de maîtrise) appliqués aux cartes et aux états de mémorisation actuels ;
 *  - l'ensemble des cartes éligibles doit être exactement `expectedEligible` (celui de l'aperçu), et les cartes
 *    tirées doivent en faire partie ; sinon 'changed' et rien n'est écrit ;
 *  - séances en cours : exactement celles dont le remplacement a été confirmé, sinon 'conflict'.
 * Aucune écriture dans les états de mémorisation ni l'historique : la répétition espacée n'est pas concernée.
 * v0.3.0-a2 : un test à temps limité reçoit ici, dans la même écriture, son échéance absolue (`now` + limite).
 */
export async function startTestSession(
  db: DB,
  req: {
    /** Séance construite d'après l'aperçu (périmètre, réglages, cartes tirées) */
    session: TestSession;
    /** Identifiants des cartes éligibles affichées dans l'aperçu */
    expectedEligible: readonly string[];
    confirmedReplace: readonly string[];
    now?: string;
  },
): Promise<TestLaunchResult> {
  const { session } = req;
  if (session.status !== 'in_progress' || session.mode !== 'libre') throw new Error('La nouvelle séance doit être un test libre « en cours ».');
  const now = req.now ?? new Date().toISOString();
  const tx = db.transaction(['sessions', 'cards', 'reviewStates'], 'readwrite');
  try {
    const sessions = tx.objectStore('sessions');
    const running = await sessions.index('byStatus').getAll('in_progress');
    if (!sameRunning(running, req.confirmedReplace)) {
      await tx.done;
      return { status: 'conflict', running: running.map(runningInfo) };
    }
    const [cards, stateList] = await Promise.all([tx.objectStore('cards').getAll(), tx.objectStore('reviewStates').getAll()]);
    const metas = cards.map(toMeta);
    const scoped = resolveScope(session.scope, buildTaxonomy(metas), metas);
    const { eligible } = applyTestFilters(
      scoped,
      { format: session.config.format, filters: session.config.filters ?? NO_FILTERS },
      new Map(stateList.map((st) => [st.cardId, st])),
    );
    const current = new Set(eligible.map((m) => m.cardId));
    const expected = new Set(req.expectedEligible);
    const same = current.size === expected.size && [...expected].every((id) => current.has(id));
    if (!same || !session.cardIds.every((id) => current.has(id))) {
      await tx.done;
      const reason =
        current.size !== expected.size
          ? `le test compterait maintenant ${current.size} carte(s) éligible(s) au lieu de ${expected.size}`
          : 'les cartes répondant aux critères ont changé';
      return { status: 'changed', eligibleCount: current.size, expectedCount: expected.size, reason };
    }
    const stored = withDeadline(session, now);
    const { ops, abandoned } = await abandonRunningAndAdd(sessions, stored, now);
    await Promise.all([...ops, tx.done]);
    return { status: 'started', abandoned, session: stored };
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

// ---------- Paramètres ----------

export async function getSetting<T>(db: DB, key: string, fallback: T): Promise<T> {
  const rec = await db.get('settings', key);
  return rec === undefined ? fallback : (rec.value as T);
}

export async function setSetting(db: DB, key: string, value: unknown): Promise<void> {
  await db.put('settings', { key, value });
}

// ---------- v1.1.0 : programme étudié ----------

/** Valeur enregistrée du programme étudié (null : jamais enregistré). */
export async function getStudiedProgram(db: DB): Promise<StudiedProgram | null> {
  return parseStudied((await db.get('settings', STUDIED_KEY))?.value);
}

/**
 * Garantit qu'un programme est enregistré. Bibliothèque antérieure à la v1.1.0, ou restaurée depuis une ancienne
 * sauvegarde : il est déduit, une seule fois, de l'historique réel de révision (unités contenant une carte déjà
 * révisée). Bibliothèque neuve : programme vide. Lecture et écriture dans une même transaction.
 */
export async function ensureStudiedProgram(db: DB, now = new Date().toISOString()): Promise<StudiedProgram> {
  const tx = db.transaction(['settings', 'reviewStates', 'reviewLog', 'cards'], 'readwrite');
  const current = parseStudied((await tx.objectStore('settings').get(STUDIED_KEY))?.value);
  if (current) {
    await tx.done;
    return current;
  }
  const [stateKeys, log, cards] = await Promise.all([
    tx.objectStore('reviewStates').getAllKeys(),
    tx.objectStore('reviewLog').getAll(),
    tx.objectStore('cards').getAll(),
  ]);
  const reviewed = new Set<string>([...stateKeys.map(String), ...log.map((l) => l.cardId)]);
  const value = toStored(new Set(unitsFromHistory(cards.map(toMeta), (id) => reviewed.has(id))), now, 'history');
  await Promise.all([tx.objectStore('settings').put({ key: STUDIED_KEY, value }), tx.done]);
  return value;
}

export async function saveStudiedProgram(db: DB, units: ReadonlySet<string>, now = new Date().toISOString()): Promise<StudiedProgram> {
  const value = toStored(units, now);
  await setSetting(db, STUDIED_KEY, value);
  return value;
}

// ---------- Refonte UX/UI : régularité (lecture seule) ----------

/**
 * Jours locaux (AAAA-MM-JJ) comportant au moins une évaluation de révision programmée (historique reviewLog).
 * v1.2 : les évaluations de test libre (mode « libre ») ne comptent pas (arbitrage 4 de la refonte).
 */
export async function listReviewDays(db: DB): Promise<Set<string>> {
  const days = new Set<string>();
  let cursor = await db.transaction('reviewLog').store.index('byDay').openCursor();
  while (cursor) {
    if (cursor.value.mode !== 'libre') days.add(cursor.value.day);
    cursor = await cursor.continue();
  }
  return days;
}
