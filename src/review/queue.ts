// Composition d'une séance de révision. Fonctions pures, testées.
//
// v1.3 (lot A, décisions d'Al du 7 décembre 2026) : la séance se règle sur le TEMPS choisi par l'utilisateur.
//  - Le temps est estimé à 1 minute par passage de carte, reprises de fin de séance comprises.
//  - Le temps du jour est respecté chaque jour, ni en dessous ni au-dessus, en une ou plusieurs séances : le décompte
//    (passagesFromLog) additionne la révision du jour et la révision personnalisée ; les tests libres n'y entrent pas.
//  - Ordre de remplissage (priorité décroissante) :
//      1. un minimum de nouvelles cartes par jour (MIN_NEW_PER_DAY), sauf pendant un gros rattrapage ;
//      2. les cartes dues, les plus anciennes d'abord ;
//      3. les nouvelles cartes « dosées » selon la charge des jours suivants (forecastNewBudget, piste P1) ;
//      4. les cartes proches de leur échéance (fenêtre d'échéance), revues un peu en avance ;
//      5. d'autres nouvelles cartes, jusqu'à la fin du temps ;
//      6. s'il ne reste aucune nouvelle carte : révisions anticipées, la carte la plus proche de son échéance d'abord.
//    Une carte déjà revue aujourd'hui n'est jamais reproposée en avance le même jour (étapes 4 et 6).
//    Les cartes non retenues (dues comprises) passent au jour suivant, où elles restent prioritaires par ancienneté.
//  - Nouvelles cartes : d'abord celles ratées en test libre, puis la première carte de chaque notion jamais vue,
//    puis la suite des notions déjà ouvertes (piste G2). Alternance des matières (tourniquet) à chaque étape.
//  - Ordre de présentation : celui de la priorité (dues, puis nouvelles, puis cartes en avance), le minimum de
//    nouvelles cartes étant présenté juste après les dues et protégé : quand une reprise « À revoir » s'ajoute à une
//    séance qui remplit déjà le temps, c'est la dernière carte non encore vue et non protégée qui est retirée
//    (voir tests/session.ts, withRepeatIfNeeded).
import type { CardMeta } from '../domain/types';
import { pathKeyOf } from '../taxonomy/tree';
import { addDays, dueOrderDay, inDueWindow, isDue, type ReviewLogEntry, type ReviewState } from './schedule';

/** Minimum de nouvelles cartes par jour (garde-fou de découverte G1, validé le 6 décembre 2026) */
export const MIN_NEW_PER_DAY = 3;
/** Le minimum est suspendu quand les cartes dues dépassent ce multiple du temps du jour (gros rattrapage) */
export const BIG_BACKLOG_FACTOR = 2;

/**
 * Nouvelles cartes introduites aujourd'hui en révision : une carte compte lorsqu'elle reçoit sa PREMIÈRE évaluation
 * de la journée en révision ALORS QU'ELLE ÉTAIT NOUVELLE (aucun état). Le décompte s'appuie sur l'historique, jamais
 * effacé. Les reprises de fin de séance et les tests libres ne comptent pas.
 */
export function introducedFromLog(entries: Iterable<Pick<ReviewLogEntry, 'cardId' | 'day' | 'repeat' | 'previousDueDay' | 'mode'>>, today: string): number {
  const ids = new Set<string>();
  for (const e of entries) if (e.day === today && !e.repeat && e.previousDueDay === undefined && e.mode !== 'libre') ids.add(e.cardId);
  return ids.size;
}

/** v1.3 : minutes déjà utilisées aujourd'hui (1 par passage en révision, reprises comprises ; tests libres exclus). */
export function passagesFromLog(entries: Iterable<Pick<ReviewLogEntry, 'day' | 'mode'>>, today: string): number {
  let n = 0;
  for (const e of entries) if (e.day === today && e.mode !== 'libre') n++;
  return n;
}

/** v1.3 : minutes restantes aujourd'hui. */
export function remainingMinutes(dailyMinutes: number, usedToday: number): number {
  return Math.max(0, Math.floor(dailyMinutes) - usedToday);
}

export interface FreeTestInfo {
  /** Cartes sans état dont la dernière réponse de test libre est ratée (« À revoir » ou « Difficile ») */
  failed: Set<string>;
  /** Cartes sans état dont la dernière réponse de test libre, faite avant aujourd'hui, est juste */
  successBefore: Set<string>;
}

/** v1.3 : ce que les tests libres ont appris sur les cartes jamais révisées (historique des tests libres). */
export function freeTestInfo(
  libreEntries: Iterable<Pick<ReviewLogEntry, 'cardId' | 'at' | 'day' | 'rating' | 'mode'>>,
  hasState: (cardId: string) => boolean,
  today: string,
): FreeTestInfo {
  const last = new Map<string, Pick<ReviewLogEntry, 'at' | 'day' | 'rating'>>();
  for (const e of libreEntries) {
    if (e.mode !== 'libre' || hasState(e.cardId)) continue;
    const prev = last.get(e.cardId);
    if (!prev || prev.at <= e.at) last.set(e.cardId, e);
  }
  const failed = new Set<string>();
  const successBefore = new Set<string>();
  for (const [id, e] of last) {
    if (e.rating === 'again' || e.rating === 'hard') failed.add(id);
    else if (e.day < today) successBefore.add(id);
  }
  return { failed, successBefore };
}

/**
 * Alterne les éléments par matière : 1re de la matière A, 1re de B, 1re de C, 2e de A…
 * L'ordre interne de chaque matière et l'ordre de première apparition des matières sont conservés.
 */
export function roundRobinByMatiere<T extends Pick<CardMeta, 'matiere'>>(items: readonly T[]): T[] {
  const groups = new Map<string, T[]>();
  for (const it of items) {
    const g = groups.get(it.matiere);
    if (g) g.push(it);
    else groups.set(it.matiere, [it]);
  }
  const lists = [...groups.values()];
  const out: T[] = [];
  for (let i = 0; out.length < items.length; i++) {
    for (const l of lists) if (i < l.length) out.push(l[i]!);
  }
  return out;
}

/** G2 : première carte de chaque notion jamais vue (aucune carte de la notion n'a d'état) en tête. */
export function orderFreshByNotionNovelty(fresh: readonly CardMeta[], touchedUnits: ReadonlySet<string>): CardMeta[] {
  const first: CardMeta[] = [];
  const rest: CardMeta[] = [];
  const opened = new Set<string>();
  for (const m of fresh) {
    const u = pathKeyOf(m);
    if (!touchedUnits.has(u) && !opened.has(u)) {
      opened.add(u);
      first.push(m);
    } else rest.push(m);
  }
  return [...roundRobinByMatiere(first), ...roundRobinByMatiere(rest)];
}

/**
 * P1 : nouvelles cartes « dosées » aujourd'hui, d'après la charge prévue : 85 % du temps du jour, diminués de la
 * charge la plus forte entre aujourd'hui (cartes dues) et la moyenne des 7 jours suivants. Ne sert qu'à l'ordre de
 * remplissage : le temps restant est toujours rempli.
 */
export function forecastNewBudget(states: Iterable<Pick<ReviewState, 'dueDay' | 'checkDay'>>, today: string, dailyMinutes: number): number {
  const horizon = 7;
  const last = addDays(today, horizon);
  let dueToday = 0;
  let upcoming = 0;
  for (const s of states) {
    const d = dueOrderDay(s);
    if (d <= today) dueToday++;
    else if (d <= last) upcoming++;
  }
  return Math.max(0, Math.floor(dailyMinutes * 0.85 - Math.max(dueToday, upcoming / horizon)));
}

export interface DayContext {
  /** Temps du jour choisi par l'utilisateur, en minutes */
  dailyMinutes: number;
  /** Minutes restantes aujourd'hui (voir remainingMinutes) */
  remaining: number;
  /** Nouvelles cartes déjà introduites aujourd'hui en révision (voir introducedFromLog) */
  newToday: number;
  /** Cartes jamais révisées ratées en test libre (voir freeTestInfo) */
  freeFailed?: ReadonlySet<string>;
}

/** v1.3 : contexte du jour à partir de l'historique du jour et des réponses de test libre. */
export function dayContext(
  dailyMinutes: number,
  dayLog: readonly Pick<ReviewLogEntry, 'cardId' | 'day' | 'repeat' | 'previousDueDay' | 'mode'>[],
  libreEntries: Iterable<Pick<ReviewLogEntry, 'cardId' | 'at' | 'day' | 'rating' | 'mode'>>,
  hasState: (cardId: string) => boolean,
  today: string,
): DayContext {
  return {
    dailyMinutes,
    remaining: remainingMinutes(dailyMinutes, passagesFromLog(dayLog, today)),
    newToday: introducedFromLog(dayLog, today),
    freeFailed: freeTestInfo(libreEntries, hasState, today).failed,
  };
}

export interface ReviewPlan {
  /** Cartes dues retenues (les plus anciennes d'abord, alternées par matière) */
  due: string[];
  /** Nouvelles cartes retenues */
  fresh: string[];
  /** Cartes revues un peu en avance (fenêtre d'échéance) */
  soon: string[];
  /** Révisions anticipées hors fenêtre (aucune nouvelle carte disponible) */
  early: string[];
  /** File de la séance, dans l'ordre de présentation */
  queue: string[];
  /** Nouvelles cartes du minimum quotidien, protégées quand une reprise impose de retirer une carte */
  protect: string[];
  /** Cartes dues non retenues faute de temps (elles passent au jour suivant) */
  dueDeferred: number;
  /** Nouvelles cartes disponibles dans le périmètre (retenues ou non) */
  freshAvailable: number;
  /** Minutes du temps restant que la file ne remplit pas (périmètre trop petit) */
  slack: number;
  /** Prochaine échéance future du périmètre (pour un message « rien à réviser ») */
  nextDueDay?: string;
}

interface Item {
  m: CardMeta;
  s: ReviewState;
  i: number;
}

const byDue = (a: Item, b: Item) => {
  const x = dueOrderDay(a.s);
  const y = dueOrderDay(b.s);
  return x < y ? -1 : x > y ? 1 : a.i - b.i;
};

/** v1.3 : compose la séance du jour dans le temps restant (voir l'en-tête du fichier). */
export function planDay(
  scoped: readonly CardMeta[],
  states: ReadonlyMap<string, ReviewState>,
  today: string,
  ctx: DayContext,
  /** Réglage interne (simulations de calibrage) */
  tuning: { bigBacklogFactor?: number } = {},
): ReviewPlan {
  const due: Item[] = [];
  const soon: Item[] = [];
  const later: Item[] = [];
  const freeFailed: CardMeta[] = [];
  const fresh: CardMeta[] = [];
  const touched = new Set<string>();
  const scopedStates: ReviewState[] = [];
  let nextDueDay: string | undefined;
  const seen = new Set<string>();
  scoped.forEach((m, i) => {
    if (seen.has(m.cardId)) return;
    seen.add(m.cardId);
    const s = states.get(m.cardId);
    if (!s) {
      (ctx.freeFailed?.has(m.cardId) ? freeFailed : fresh).push(m);
      return;
    }
    scopedStates.push(s);
    touched.add(pathKeyOf(m));
    if (isDue(s, today)) due.push({ m, s, i });
    else {
      if (!nextDueDay || dueOrderDay(s) < nextDueDay) nextDueDay = dueOrderDay(s);
      // Une carte déjà revue aujourd'hui n'est pas reproposée en avance le même jour
      if (s.lastReviewedDay < today) (inDueWindow(s, today) ? soon : later).push({ m, s, i });
    }
  });
  due.sort(byDue);
  soon.sort(byDue);
  later.sort(byDue);
  // Sélection par ancienneté de l'échéance, puis présentation en alternant les matières (correction lot A) : alterner
  // AVANT de couper la file réservait à chaque matière la même part des places, et la plus grosse matière accumulait
  // un retard durable quand les cartes dues dépassaient le temps du jour.
  const dueIds = due.map((d) => d.m.cardId);
  const soonIds = soon.map((d) => d.m.cardId);
  const laterIds = later.map((d) => d.m.cardId);
  const metaOf = new Map([...due, ...soon].map((d) => [d.m.cardId, d.m] as const));
  const alternate = (ids: readonly string[]) => roundRobinByMatiere(ids.map((id) => metaOf.get(id)!)).map((m) => m.cardId);
  const freshIds = [...roundRobinByMatiere(freeFailed), ...orderFreshByNotionNovelty(fresh, touched)].map((m) => m.cardId);

  let room = Math.max(0, Math.floor(ctx.remaining));
  const take = (ids: readonly string[], n: number) => {
    const k = Math.max(0, Math.min(ids.length, n, room));
    room -= k;
    return ids.slice(0, k);
  };
  const bigBacklog = dueIds.length > (tuning.bigBacklogFactor ?? BIG_BACKLOG_FACTOR) * ctx.dailyMinutes;
  const minimum = bigBacklog ? 0 : Math.max(0, MIN_NEW_PER_DAY - ctx.newToday);
  const reserve = take(freshIds, minimum);
  const dueTaken = alternate(take(dueIds, Infinity));
  const dosed = take(freshIds.slice(reserve.length), forecastNewBudget(scopedStates, today, ctx.dailyMinutes) - reserve.length);
  const soonTaken = alternate(take(soonIds, Infinity));
  const moreFresh = take(freshIds.slice(reserve.length + dosed.length), Infinity);
  const freshTaken = [...reserve, ...dosed, ...moreFresh];
  // Révisions anticipées seulement quand toutes les nouvelles cartes du périmètre sont déjà retenues
  const early = freshTaken.length === freshIds.length ? take(laterIds, Infinity) : [];
  return {
    due: dueTaken,
    fresh: freshTaken,
    soon: soonTaken,
    early,
    queue: [...dueTaken, ...reserve, ...dosed, ...soonTaken, ...moreFresh, ...early],
    protect: reserve,
    dueDeferred: dueIds.length - dueTaken.length,
    freshAvailable: freshIds.length,
    slack: room,
    nextDueDay,
  };
}

/** Deux files identiques (mêmes cartes, même ordre) ? Sert à revalider une séance au moment du lancement. */
export function sameQueue(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

/**
 * v1.1.0 : aperçu d'une séance. Répartit les cartes dues entre « en retard » (échéance antérieure à aujourd'hui)
 * et « à revoir aujourd'hui » (échéance aujourd'hui). Ne change ni la file ni son ordre.
 */
export function splitDue(due: readonly string[], states: ReadonlyMap<string, Pick<ReviewState, 'dueDay'>>, today: string): { overdue: number; today: number } {
  let overdue = 0;
  for (const id of due) {
    const s = states.get(id);
    if (s && s.dueDay < today) overdue++;
  }
  return { overdue, today: due.length - overdue };
}
