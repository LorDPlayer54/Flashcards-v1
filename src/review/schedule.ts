// Algorithme de répétition espacée (lot 2, révisé en v1.3, lot A de décembre 2026). Fonctions pures, testées.
//
// v1.3 (décisions d'Al du 7 décembre 2026, voir DECISIONS_2026-12.md) :
//  - échelles prolongées (P2) : « Correct » 3, 7, 14, 30, 60, 120, 180 jours ; « Facile » 7, 14, 30, 60, 120, 180, 240 ;
//  - réussite tardive valorisée (P4) : une réussite après l'échéance prend au moins le palier correspondant au temps
//    réellement tenu depuis la révision précédente (sans dépasser l'échelle) ;
//  - révision anticipée hors fenêtre d'échéance (bibliothèque épuisée) : une réussite ne change pas le calendrier ;
//  - test libre sur une carte jamais révisée : aucun état de mémorisation (la réponse est seulement historisée) ;
//  - accélération selon la maîtrise de la notion : voir acceleration.ts (appliquée par le stockage).
//
// Règles (cahier des charges §5.2), précisées ici :
//  - Échéances au JOUR près, en date locale (« AAAA-MM-JJ »). Une carte est due si son échéance ≤ aujourd'hui.
//  - « À revoir »   : série de réussites remise à 0, statut « learning », échéance J+1.
//                     Pendant la séance, la carte est reproposée UNE fois en fin de séance (voir tests/session.ts) ;
//                     cette reprise est historisée mais ne modifie pas l'échéance (J+1 reste acquis).
//  - « Difficile »  : statut « learning », échéance J+1, la série redescend d'un cran (minimum 0) :
//                     la prochaine réussite reprend l'échelle un palier plus bas.
//  - « Correct »    : série + 1, intervalle = palier de la série sur l'échelle GOOD_LADDER (dernier palier ensuite).
//  - « Facile »     : série + 1, intervalle = palier de la série sur l'échelle EASY_LADDER (dernier palier ensuite).
//    L'intervalle dépend donc de l'historique individuel de la carte (sa série de réussites).
//  - Carte « maîtrisée » : dernière note Correct/Facile ET intervalle ≥ 14 jours.
import type { SelfEval } from '../domain/types';

export type Rating = SelfEval; // 'again' | 'hard' | 'good' | 'easy'
export type ReviewStatus = 'new' | 'learning' | 'review';

/** v1.3 (P2) : échelles prolongées. Un état antérieur garde son échéance ; la règle s'applique à sa prochaine réussite. */
export const GOOD_LADDER = [3, 7, 14, 30, 60, 120, 180] as const;
export const EASY_LADDER = [7, 14, 30, 60, 120, 180, 240] as const;
export const MASTERED_MIN_INTERVAL = 14;

/**
 * v1.3 : marque du contrôle automatique de l'accélération (voir acceleration.ts). Posée quand une carte passe le point
 * de décision (première série de deux bonnes réponses, une seule fois par carte) : 14 ou 30 = saut appliqué,
 * 0 = rythme normal. Effacée à l'évaluation suivante (sauf révision anticipée réussie), dont le résultat alimente
 * l'échantillon du rythme correspondant.
 */
export type AccelMark = 0 | 14 | 30;

export interface ReviewState {
  cardId: string;
  status: Exclude<ReviewStatus, 'new'>;
  reviewCount: number;
  /** Nombre de « À revoir » reçus */
  lapses: number;
  /** Série de réussites courante (sert à choisir le palier) */
  successStreak: number;
  lastRating: Rating;
  intervalDays: number;
  /** Date locale de la première révision (sert au plafond de nouvelles cartes par jour) */
  firstReviewedDay: string;
  lastReviewedAt: string;
  lastReviewedDay: string;
  /** Prochaine échéance, date locale AAAA-MM-JJ */
  dueDay: string;
  /**
   * Tests libres (v1.2) : 'libre' si la dernière évaluation effective vient d'un test libre ; absent pour la
   * révision programmée (et pour les états antérieurs).
   */
  lastSource?: 'libre';
  /**
   * Tests libres (v1.2) : état AVANT la première évaluation effective du jour `lastReviewedDay` (null : carte
   * nouvelle). Sert à remplacer, le même jour, une évaluation par une autre plus informative (révision après test
   * libre) ou plus défavorable, sans cumuler deux progressions. Absent pour les états antérieurs.
   */
  dayBase?: DayBase | null;
  /** v1.3 : voir AccelMark. Absent hors point de décision et pour les états antérieurs. */
  accel?: AccelMark;
  /**
   * v1.3 (lot B) : vérification après une reformulation de la carte. La carte est proposée en révision à partir de cette
   * date, sans que son échéance change : réussie, elle garde son calendrier (révision anticipée) ; ratée, elle repart
   * normalement. Effacée par toute évaluation effective.
   */
  checkDay?: string;
}

/** Copie d'un état de mémorisation, sans identifiant ni base du jour */
export type DayBase = Omit<ReviewState, 'cardId' | 'dayBase'>;

// ---------- Dates locales ----------

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Date locale du jour (fuseau de l'appareil), au format AAAA-MM-JJ. */
export function localDay(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Ajoute des jours à une date AAAA-MM-JJ (calcul en UTC : insensible aux changements d'heure). */
export function addDays(day: string, n: number): string {
  if (!DAY_RE.test(day)) throw new Error(`Date invalide : ${day}`);
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const t = new Date(Date.UTC(y, m - 1, d + n));
  const p = (v: number) => String(v).padStart(2, '0');
  return `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}`;
}

/** Écart en jours entre deux dates AAAA-MM-JJ (b − a). */
export function daysBetween(a: string, b: string): number {
  const toUtc = (s: string) => {
    const [y, m, d] = s.split('-').map(Number) as [number, number, number];
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((toUtc(b) - toUtc(a)) / 86_400_000);
}

// ---------- Algorithme ----------

function ladderValue(ladder: readonly number[], streak: number): number {
  return ladder[Math.min(Math.max(streak, 1), ladder.length) - 1]!;
}

/**
 * Applique une évaluation à l'état d'une carte (undefined = carte nouvelle) et renvoie le nouvel état.
 * `today` = date locale de la révision ; `nowIso` = horodatage exact.
 */
export function applyRating(prev: ReviewState | undefined, cardId: string, rating: Rating, today: string, nowIso: string): ReviewState {
  const base = {
    cardId,
    reviewCount: (prev?.reviewCount ?? 0) + 1,
    lapses: prev?.lapses ?? 0,
    firstReviewedDay: prev?.firstReviewedDay ?? today,
    lastReviewedAt: nowIso,
    lastReviewedDay: today,
    lastRating: rating,
  };
  const streak = prev?.successStreak ?? 0;
  switch (rating) {
    case 'again':
      return { ...base, status: 'learning', lapses: base.lapses + 1, successStreak: 0, intervalDays: 1, dueDay: addDays(today, 1) };
    case 'hard':
      return { ...base, status: 'learning', successStreak: Math.max(0, streak - 1), intervalDays: 1, dueDay: addDays(today, 1) };
    case 'good':
    case 'easy': {
      const ladder: readonly number[] = rating === 'good' ? GOOD_LADDER : EASY_LADDER;
      let s = streak + 1;
      let interval = ladderValue(ladder, s);
      // v1.3 (P4) : réussite tardive, palier du temps réellement tenu s'il est supérieur
      if (prev && prev.status === 'review' && today > prev.dueDay) {
        const held = daysBetween(prev.lastReviewedDay, today);
        let idx = -1;
        for (let i = 0; i < ladder.length; i++) if (ladder[i]! <= held) idx = i;
        if (idx >= 0 && ladder[idx]! > interval) {
          interval = ladder[idx]!;
          s = idx + 1;
        }
      }
      return { ...base, status: 'review', successStreak: s, intervalDays: interval, dueDay: addDays(today, interval) };
    }
  }
}

/** Palier d'une échelle pour une série donnée (exporté pour l'accélération). */
export function ladderFor(rating: 'good' | 'easy'): readonly number[] {
  return rating === 'good' ? GOOD_LADDER : EASY_LADDER;
}

// ---------- Tests libres et évaluations du même jour (v1.2) ----------
//
// Révision programmée : règles ci-dessus, inchangées (applyRating). Seule exception : si la carte a déjà reçu
// aujourd'hui une évaluation effective en test libre, l'évaluation de révision la REMPLACE (calcul à partir de
// l'état d'avant cette évaluation) au lieu de s'y ajouter.
//
// Test libre (applyFreeTest) :
//  - échec (QCM faux = « À revoir », question ouverte « À revoir » ou « Difficile ») : règle de révision
//    correspondante, quelle que soit l'échéance ;
//  - question ouverte « Correct » ou « Facile » : règle de révision correspondante si la carte est dans sa
//    fenêtre d'échéance (voir inDueWindow), sinon sans effet ;
//  - QCM juste : règle « Correct » si la carte est due (échéance atteinte ou dépassée), sinon sans effet ;
//  - carte jamais révisée (v1.3) : aucun état n'est créé, la carte reste parmi les nouvelles cartes et entre en
//    révision à son tour, dans le temps du jour. La réponse est historisée (stockage) : ratée, la carte passe en tête
//    des nouvelles cartes ; réussie, elle compte comme sa première bonne réponse (voir acceleration.ts) ;
//  - une seule évaluation effective par carte et par jour : une nouvelle évaluation du même jour n'est prise en
//    compte que si elle est plus défavorable, et elle remplace alors la précédente.
// Une évaluation « sans effet » ne modifie pas l'état ; depuis la v1.3 elle est historisée (maîtrise des notions).
//
// Révision anticipée (v1.3) : une carte revue en révision avant sa fenêtre d'échéance (cas d'une bibliothèque dont
// toutes les cartes sont déjà en cours d'apprentissage) garde son calendrier en cas de réussite ; un échec suit la
// règle normale.

const RANK: Record<Rating, number> = { again: 0, hard: 1, good: 2, easy: 2 };

/** Signal d'une réponse de test libre */
export type FreeSignal = { kind: 'mcq'; correct: boolean } | { kind: 'open'; rating: Rating };

/**
 * Fenêtre d'échéance : la carte est due, en retard, ou dans le dernier quart de son intervalle
 * (1 à 3 j : l'échéance ; 7 j : 1 jour avant ; 14 j : 3 ; 30 j : 7 ; 60 j : 15 ; 120 j : 30).
 */
export function inDueWindow(state: Pick<ReviewState, 'dueDay' | 'intervalDays'>, today: string): boolean {
  return today >= addDays(state.dueDay, -Math.floor(Math.max(0, state.intervalDays) / 4));
}

function snapshot(s: ReviewState): DayBase {
  const { cardId: _id, dayBase: _base, ...rest } = s;
  return rest;
}

function fromBase(base: DayBase | null | undefined, cardId: string): ReviewState | undefined {
  return base ? { ...base, cardId } : undefined;
}

/** Ajoute la base du jour et la source ; aucune propriété indéfinie (sauvegarde JSON fidèle). */
function finish(next: ReviewState, base: DayBase | null, source: 'revision' | 'libre'): ReviewState {
  const { lastSource: _s, dayBase: _b, ...rest } = next;
  return source === 'libre' ? { ...rest, lastSource: 'libre', dayBase: base } : { ...rest, dayBase: base };
}

/** Base du jour : état d'avant la première évaluation effective d'aujourd'hui. */
function baseFor(prev: ReviewState | undefined, today: string): DayBase | null {
  if (!prev) return null;
  if (prev.lastReviewedDay === today && prev.dayBase !== undefined) return prev.dayBase;
  return snapshot(prev);
}

/** Évaluation de révision programmée (règles du lot 2), qui remplace une évaluation de test libre du même jour. */
export function applyRevision(prev: ReviewState | undefined, cardId: string, rating: Rating, today: string, nowIso: string): ReviewState {
  const base = baseFor(prev, today);
  const replacesFree = prev !== undefined && prev.lastReviewedDay === today && prev.lastSource === 'libre' && prev.dayBase !== undefined;
  const from = replacesFree ? fromBase(base, cardId) : prev;
  if (from && isEarlyReview(from, today) && (rating === 'good' || rating === 'easy')) {
    // v1.3 : révision anticipée réussie, calendrier inchangé (pas de montée de palier prématurée) ; lot B : une
    // vérification après reformulation réussie remet ainsi la carte à sa place
    const { checkDay: _check, ...kept } = from;
    return finish({ ...kept, cardId, reviewCount: from.reviewCount + 1, lastReviewedAt: nowIso, lastReviewedDay: today, lastRating: rating }, base, 'revision');
  }
  return finish(applyRating(from, cardId, rating, today, nowIso), base, 'revision');
}

/** v1.3 : révision avant la fenêtre d'échéance (anticipée). */
export function isEarlyReview(state: Pick<ReviewState, 'dueDay' | 'intervalDays'>, today: string): boolean {
  return !inDueWindow(state, today);
}

/** Évaluation de test libre ; undefined = sans effet sur la mémorisation. */
export function applyFreeTest(prev: ReviewState | undefined, cardId: string, signal: FreeSignal, today: string, nowIso: string): ReviewState | undefined {
  const rating: Rating = signal.kind === 'mcq' ? (signal.correct ? 'good' : 'again') : signal.rating;
  const success = rating === 'good' || rating === 'easy';
  const base = baseFor(prev, today);
  let from = prev;
  if (prev && prev.lastReviewedDay === today) {
    // Même jour : seule une évaluation plus défavorable compte, et elle remplace la précédente
    if (RANK[rating] >= RANK[prev.lastRating]) return undefined;
    from = prev.dayBase !== undefined ? fromBase(prev.dayBase, cardId) : prev;
  }
  // v1.3 : carte jamais révisée, aucun état (la réponse est seulement historisée par le stockage)
  if (!prev) return undefined;
  if (!success) return finish(applyRating(from, cardId, rating, today, nowIso), base, 'libre');
  if (!from) {
    // Carte dont l'état date d'aujourd'hui (base nulle) : première réussite prudente (J+3), règle de la 1.2
    const first = applyRating(undefined, cardId, 'good', today, nowIso);
    return finish({ ...first, lastRating: rating }, base, 'libre');
  }
  const counts = signal.kind === 'mcq' ? from.dueDay <= today : inDueWindow(from, today);
  return counts ? finish(applyRating(from, cardId, rating, today, nowIso), base, 'libre') : undefined;
}

/** Date à partir de laquelle la carte est proposée : échéance, ou vérification après reformulation si plus proche. */
export function dueOrderDay(state: Pick<ReviewState, 'dueDay' | 'checkDay'>): string {
  return state.checkDay !== undefined && state.checkDay < state.dueDay ? state.checkDay : state.dueDay;
}

export function isDue(state: ReviewState | undefined, today: string): boolean {
  return state !== undefined && dueOrderDay(state) <= today;
}

export function isMastered(state: ReviewState | undefined): boolean {
  return state !== undefined && (state.lastRating === 'good' || state.lastRating === 'easy') && state.intervalDays >= MASTERED_MIN_INTERVAL;
}

export function statusOf(state: ReviewState | undefined): ReviewStatus {
  return state ? state.status : 'new';
}

export const STATUS_LABELS: Record<ReviewStatus, string> = {
  new: 'Nouvelle',
  learning: 'En apprentissage',
  review: 'En révision',
};

/**
 * Historique : une ligne par évaluation enregistrée, jamais supprimée (même si la carte l'est) ni modifiée, sauf sa
 * notion (`unit`, v1.3, voir ce champ).
 */
export interface ReviewLogEntry {
  logId: string;
  cardId: string;
  sessionId: string;
  /** Horodatage exact et date locale de l'évaluation */
  at: string;
  day: string;
  rating: Rating;
  /** Justesse objective, pour les QCM seulement */
  correct?: boolean;
  /** Vrai pour la reprise de fin de séance d'une carte « À revoir » (sans effet sur l'échéance) */
  repeat: boolean;
  /** Tests libres (v1.2) : 'libre' pour une évaluation de test libre ; absent pour la révision programmée */
  mode?: 'libre';
  /** Échéance avant / après cette évaluation */
  previousDueDay?: string;
  intervalDays: number;
  dueDay: string;
  /**
   * v1.3 : notion de la carte (chemin de classement `pathKey`) au moment de l'évaluation ; quand la carte est
   * supprimée ou sa progression réinitialisée, notion où elle était classée en dernier ; suit une fusion de libellés.
   * Lignes antérieures à la v1.3 : rattachées au même moment, ou à la restauration d'une ancienne sauvegarde (sauf
   * cartes déjà supprimées ou réinitialisées avant la v1.3, dont la notion est inconnue). Sert à la maîtrise des
   * notions, qui survit ainsi au remplacement ou à la suppression des cartes.
   */
  unit?: string;
  /** v1.3 : réponse de test libre sans effet sur l'état de mémorisation (carte jamais révisée, ou hors fenêtre) */
  noEffect?: true;
  /** v1.3 : décision d'accélération prise à cette évaluation (voir AccelMark) */
  accel?: AccelMark;
  /**
   * v1.3 (lot B) : question évaluée, quand la carte a été remplacée au moins une fois : valeur de Card.historyFrom au
   * moment de l'évaluation. Absent : question d'origine. Chaque question remplacée garde ainsi ses propres preuves.
   */
  questionFrom?: string;
}
