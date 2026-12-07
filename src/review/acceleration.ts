// v1.3 (lot A) : accélération selon la maîtrise de la notion, et son contrôle automatique. Fonctions pures, testées.
//
// Règle d'Al (7 décembre 2026). Une nouvelle carte suit le rythme normal jusqu'à sa PREMIÈRE série de deux bonnes
// réponses consécutives, données à des jours différents, même après un échec initial (correction I2). À ce moment :
//  - pas de données sur la notion, ou notion pas assez maîtrisée : rythme normal ;
//  - notion bien maîtrisée : saut à 14 jours ;
//  - notion parfaitement maîtrisée : saut à 30 jours.
// Une carte ne passe ce point de décision qu'une fois : accélérée puis ratée, elle reste au rythme normal.
// Une réponse juste en test libre sur une carte jamais révisée compte comme première bonne réponse (correction I3).
//
// Maîtrise d'une notion (correction B2) : elle repose sur des PREUVES DE RÉTENTION, jamais sur un saut accordé par
// l'accélération et pas encore vérifié.
//  - Pour chaque carte, son historique effectif (révisions et tests libres qui ont modifié l'état, hors reprises ; une
//    évaluation par jour, la plus défavorable) est rejoué avec les règles normales (applyRevision, P4 compris), sans
//    aucun saut : on obtient l'intervalle GAGNÉ par ses réussites. Un saut à 14 ou 30 jours ne compte donc qu'une fois
//    vérifié : réussie à son échéance, la carte obtient ce palier par la règle de la réussite tardive (P4).
//    Dans ce rejeu, la durée tenue d'une réussite tardive se compte depuis la dernière exposition de la carte, y compris
//    un test libre sans effet sur l'état (lot A corrigé, 2e correction).
//  - Une carte « atteint le palier de N jours » (N = 14 ou 30) si son intervalle gagné a atteint N jours, ou si elle a
//    échoué à une évaluation faite au moins N jours après son exposition précédente (une réponse fausse à un QCM de test
//    libre compte ; une réussite ne compte que par le rejeu). Elle « le tient » si son intervalle gagné actuel est d'au
//    moins N jours.
//  - Seuils validés le 7 décembre, appliqués aux cartes qui ont atteint le palier :
//      bien maîtrisée : au moins 3 cartes au palier de 14 jours, dont au moins 70 % le tiennent, au plus 2 erreurs
//      sur les 10 dernières évaluations de la notion ;
//      parfaitement maîtrisée : au moins 5 cartes au palier de 30 jours, dont au moins 90 % le tiennent, au plus
//      1 erreur.
//  - Conséquences : aucune attente supplémentaire (une carte au rythme normal compte dès qu'elle a gagné le palier,
//    comme au lot A) ; une carte accélérée ne compte qu'après vérification ; l'arrivée d'un nouveau lot de cartes ne
//    dilue pas la maîtrise (une carte qui n'a pas atteint le palier n'entre pas au dénominateur) ; les échecs récents
//    comptent (fenêtre d'erreurs, et une carte ratée ne tient plus son palier).
//  - Erreurs récentes : fenêtre des 10 dernières évaluations (en poids) ; une réponse juste à un QCM de test libre
//    pèse 0,5 ; une seule réponse de test libre par carte et par jour (la plus défavorable).
//  - Preuves conservées après suppression ou remplacement des cartes (historique par notion, champ `unit`) ; une
//    carte reclassée compte pour sa notion actuelle seulement ; une carte dont l'historique individuel a été
//    réinitialisé (champ Card.historyFrom) apporte ses anciennes preuves à la notion comme une carte disparue.
//  - Historiques des versions précédentes : seules les évaluations réellement enregistrées sont rejouées.
//  - La carte évaluée est exclue des preuves de sa notion. Une carte sans libellé de notion n'est jamais accélérée.
//
// Contrôle automatique (correction I1) : le résultat de la révision qui suit chaque décision est conservé, dans un
// échantillon PROPRE À CHAQUE RYTHME (normal, 14 jours, 30 jours), sur 120 jours. Si les cartes d'un palier échouent
// plus de deux fois plus que les cartes au rythme normal (au moins 30 cas), le palier est suspendu : 30 → 14 →
// normal. Pendant la suspension, une carte sur quatre (choix déterministe) est encore essayée au palier suspendu :
// ses résultats renouvellent l'échantillon, et le palier est réactivé dès que les 30 derniers cas redeviennent bons.
// Les échecs en test libre avant l'échéance comptent. Rien n'est montré à l'utilisateur.
import { addDays, applyRevision, daysBetween, ladderFor, type AccelMark, type Rating, type ReviewLogEntry, type ReviewState } from './schedule';

export type NotionLevel = 'none' | 'good' | 'perfect';

export const NOTION_RULE = {
  good: { minCards: 3, minHeld: 0.7, heldDays: 14, maxErrors: 2 },
  perfect: { minCards: 5, minHeld: 0.9, heldDays: 30, maxErrors: 1 },
  /** Fenêtre des dernières évaluations (en poids) pour compter les erreurs */
  window: 10,
  /** Poids d'une réponse juste à un QCM de test libre */
  libreMcqCorrectWeight: 0.5,
} as const;

export const ACCEL_CONTROL = {
  windowDays: 120,
  minSamples: 30,
  /** Suspension si le taux d'échec d'un palier dépasse `factor` × taux de référence */
  factor: 2,
  /** Taux de référence minimal (évite un seuil nul quand les cartes normales n'échouent presque jamais) */
  floor: 0.05,
  /** Taux de référence tant que les cartes au rythme normal sont moins de `minSamples` */
  defaultBase: 0.08,
  /** Nombre maximal de résultats conservés PAR rythme */
  keepPerLevel: 200,
  /** Pendant une suspension, une carte sur `probeEvery` est encore essayée au palier suspendu */
  probeEvery: 4,
} as const;

export const ACCEL_OUTCOMES_KEY = 'accelOutcomes';

export type HistoryEntry = Pick<ReviewLogEntry, 'cardId' | 'at' | 'day' | 'rating' | 'repeat' | 'mode' | 'correct' | 'noEffect' | 'accel' | 'questionFrom'>;

const success = (r: Rating) => r === 'good' || r === 'easy';
const RANK: Record<Rating, number> = { again: 0, hard: 1, good: 2, easy: 2 };
const byTime = (a: HistoryEntry, b: HistoryEntry) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0);

// ---------- Preuves de rétention d'une carte ----------

export interface Retention {
  /** A atteint le palier de 14 jours (intervalle gagné, ou évaluée au moins 14 jours après l'exposition précédente) */
  worked14: boolean;
  /** Intervalle gagné actuel d'au moins 14 jours */
  held14: boolean;
  worked30: boolean;
  held30: boolean;
}

/** Preuves de rétention d'une carte, d'après son historique (voir l'en-tête). */
export function retentionOf(history: readonly HistoryEntry[]): Retention {
  const all = history.filter((e) => !e.repeat).sort(byTime);
  // Échec à au moins N jours de l'exposition précédente (toute évaluation, test libre compris) : la question a atteint
  // le palier sans le tenir. Une réussite ne compte que par le rejeu ci-dessous : une réussite sans effet sur l'état
  // ne pénalise pas la notion.
  const gap = { 14: false, 30: false };
  for (let i = 1; i < all.length; i++) {
    const e = all[i]!;
    if (success(e.rating)) continue;
    const d = daysBetween(all[i - 1]!.day, e.day);
    if (d >= 14) gap[14] = true;
    if (d >= 30) gap[30] = true;
  }
  // Intervalle gagné : évaluations effectives rejouées avec les règles normales, une par jour (la plus défavorable)
  const worst = new Map<string, HistoryEntry>();
  for (const e of all) {
    if (e.noEffect) continue;
    const w = worst.get(e.day);
    if (!w || RANK[e.rating] < RANK[w.rating]) worst.set(e.day, e);
  }
  let st: ReviewState | undefined;
  let reached = 0;
  for (const day of [...worst.keys()].sort()) {
    const e = worst.get(day)!;
    // Durée réellement tenue (règle P4 du rejeu) : comptée depuis la dernière exposition, y compris un test libre
    // sans effet sur l'état. Une réussite le lendemain d'un test libre ne prouve pas 30 jours de rétention.
    let last: HistoryEntry | undefined;
    for (const x of all) {
      if (x.at >= e.at) break;
      last = x;
    }
    const from = st && last && last.day > st.lastReviewedDay ? { ...st, lastReviewedDay: last.day } : st;
    st = applyRevision(from, e.cardId, e.rating, day, e.at);
    reached = Math.max(reached, st.intervalDays);
  }
  const now = st?.intervalDays ?? 0;
  return { worked14: reached >= 14 || gap[14], held14: now >= 14, worked30: reached >= 30 || gap[30], held30: now >= 30 };
}

// ---------- Maîtrise d'une notion ----------

export interface NotionEvidence {
  worked14: number;
  held14: number;
  worked30: number;
  held30: number;
  errors: number;
}

/**
 * Preuves d'une notion. `cards` : historique groupé par question (cartes actuelles de la notion, anciennes questions,
 * cartes supprimées), la carte évaluée déjà retirée par l'appelant.
 */
export function notionEvidence(cards: readonly { cardId: string; entries: readonly HistoryEntry[] }[]): NotionEvidence {
  const ev: NotionEvidence = { worked14: 0, held14: 0, worked30: 0, held30: 0, errors: 0 };
  const all: HistoryEntry[] = [];
  for (const c of cards) {
    const r = retentionOf(c.entries);
    if (r.worked14) {
      ev.worked14++;
      if (r.held14) ev.held14++;
    }
    if (r.worked30) {
      ev.worked30++;
      if (r.held30) ev.held30++;
    }
    for (const e of c.entries) if (!e.repeat) all.push(e);
  }
  // Erreurs récentes : une réponse de test libre par carte et par jour (la plus défavorable), fenêtre pondérée
  const libreKept = new Map<string, HistoryEntry>();
  const others: HistoryEntry[] = [];
  for (const e of all) {
    if (e.mode !== 'libre') {
      others.push(e);
      continue;
    }
    const k = `${e.cardId}|${e.day}`;
    const prev = libreKept.get(k);
    if (!prev || RANK[e.rating] < RANK[prev.rating]) libreKept.set(k, e);
  }
  const recent = others.concat([...libreKept.values()]).sort((a, b) => byTime(b, a));
  let weight = 0;
  for (const e of recent) {
    if (weight >= NOTION_RULE.window) break;
    weight += e.mode === 'libre' && e.correct === true ? NOTION_RULE.libreMcqCorrectWeight : 1;
    if (e.rating === 'again') ev.errors++;
  }
  return ev;
}

export function notionLevel(ev: NotionEvidence): NotionLevel {
  const p = NOTION_RULE.perfect;
  const g = NOTION_RULE.good;
  if (ev.worked30 >= p.minCards && ev.held30 / ev.worked30 >= p.minHeld && ev.errors <= p.maxErrors) return 'perfect';
  if (ev.worked14 >= g.minCards && ev.held14 / ev.worked14 >= g.minHeld && ev.errors <= g.maxErrors) return 'good';
  return 'none';
}

// ---------- Point de décision ----------

/**
 * Carte déjà suivie : vrai si l'évaluation de révision du jour (`rating`) complète la PREMIÈRE série de deux bonnes
 * réponses consécutives de la carte, à des jours différents (correction I2). `history` : historique individuel de la
 * carte (après Card.historyFrom). Comptent les évaluations effectives (révisions et tests libres qui ont modifié
 * l'état), hors répétitions ; chaque jour vaut sa réponse la plus défavorable. Une carte déjà passée par le point de
 * décision (ligne marquée `accel`) n'y repasse jamais.
 */
export function isFirstSeries(history: readonly HistoryEntry[], rating: Rating, today: string): boolean {
  if (!success(rating)) return false;
  const worst = new Map<string, Rating>();
  for (const e of history) {
    if (e.accel !== undefined) return false;
    if (e.repeat || e.noEffect || e.day > today) continue;
    const w = worst.get(e.day);
    if (w === undefined || RANK[e.rating] < RANK[w]) worst.set(e.day, e.rating);
  }
  const w = worst.get(today);
  if (w !== undefined && RANK[w] < RANK[rating]) return false; // le jour vaut sa réponse la plus défavorable
  worst.set(today, rating);
  const days = [...worst.keys()].sort();
  for (let i = 1; i < days.length; i++) if (success(worst.get(days[i]!)!) && success(worst.get(days[i - 1]!)!)) return days[i] === today;
  return false;
}

/**
 * Carte jamais révisée dont la dernière réponse de test libre, un jour précédent, était juste (correction I3) : la
 * révision réussie du jour est sa deuxième bonne réponse. État du rythme normal correspondant (2e palier : 7 jours
 * pour « Correct », 14 pour « Facile »), avant la décision d'accélération.
 */
export function asSecondSuccess(after: ReviewState, rating: 'good' | 'easy', today: string): ReviewState {
  const interval = ladderFor(rating)[1]!;
  return { ...after, successStreak: 2, intervalDays: interval, dueDay: addDays(today, interval) };
}

/**
 * Applique la décision à l'état calculé normalement. Le saut ne raccourcit jamais un intervalle : si le rythme normal
 * donne déjà au moins le palier visé, la carte n'est pas accélérée (marque 0).
 */
export function applyDecision(after: ReviewState, rating: 'good' | 'easy', target: AccelMark, today: string): ReviewState {
  if (target === 0 || after.intervalDays >= target) return { ...after, accel: 0 };
  const ladder = ladderFor(rating);
  let idx = ladder.findIndex((d) => d >= target);
  if (idx < 0) idx = ladder.length - 1;
  const interval = ladder[idx]!;
  return { ...after, successStreak: Math.max(after.successStreak, idx + 1), intervalDays: interval, dueDay: addDays(today, interval), accel: target };
}

// ---------- Contrôle automatique ----------

export interface AccelOutcome {
  day: string;
  /** Décision prise : 0 (rythme normal), 14 ou 30 */
  level: AccelMark;
  /** Vrai si l'évaluation suivante a été « À revoir » */
  failed: boolean;
}

/** Échantillons indépendants par rythme (correction I1) */
export interface AccelSamples {
  normal: { day: string; failed: boolean }[];
  d14: { day: string; failed: boolean }[];
  d30: { day: string; failed: boolean }[];
}

const keyOf = (level: AccelMark): keyof AccelSamples => (level === 30 ? 'd30' : level === 14 ? 'd14' : 'normal');

export function emptySamples(): AccelSamples {
  return { normal: [], d14: [], d30: [] };
}

/** Lecture tolérante : nouveau format, ou liste unique des premières constructions du lot A. */
export function parseSamples(v: unknown): AccelSamples {
  const out = emptySamples();
  const valid = (o: unknown): o is { day: string; failed: boolean } =>
    typeof o === 'object' && o !== null && typeof (o as { day: unknown }).day === 'string' && typeof (o as { failed: unknown }).failed === 'boolean';
  if (Array.isArray(v)) {
    for (const o of v) if (valid(o) && [0, 14, 30].includes((o as AccelOutcome).level)) out[keyOf((o as AccelOutcome).level)].push({ day: o.day, failed: o.failed });
    return out;
  }
  if (typeof v === 'object' && v !== null) {
    for (const k of ['normal', 'd14', 'd30'] as const) {
      const xs = (v as Record<string, unknown>)[k];
      if (Array.isArray(xs)) out[k] = xs.filter(valid).map((o) => ({ day: o.day, failed: o.failed }));
    }
  }
  return out;
}

/** Ajoute un résultat à l'échantillon de son rythme ; retire les cas sortis de la fenêtre ; borne chaque rythme. */
export function pushOutcome(samples: AccelSamples, o: AccelOutcome): AccelSamples {
  const from = addDays(o.day, -ACCEL_CONTROL.windowDays);
  const k = keyOf(o.level);
  const next = { ...samples, [k]: samples[k].concat([{ day: o.day, failed: o.failed }]) };
  for (const key of ['normal', 'd14', 'd30'] as const) {
    const kept = next[key].filter((x) => x.day >= from);
    next[key] = kept.length > ACCEL_CONTROL.keepPerLevel ? kept.slice(kept.length - ACCEL_CONTROL.keepPerLevel) : kept;
  }
  return next;
}

const failRate = (xs: readonly { failed: boolean }[]) => xs.filter((o) => o.failed).length / xs.length;

/** Le palier est-il permis aujourd'hui ? (au moins 30 cas récents et plus du double d'échecs : suspendu) */
export function levelAllowed(samples: AccelSamples, level: 14 | 30, today: string): boolean {
  const from = addDays(today, -ACCEL_CONTROL.windowDays);
  const normal = samples.normal.filter((o) => o.day >= from);
  const base = normal.length >= ACCEL_CONTROL.minSamples ? failRate(normal.slice(-100)) : ACCEL_CONTROL.defaultBase;
  const limit = ACCEL_CONTROL.factor * Math.max(base, ACCEL_CONTROL.floor);
  const xs = samples[keyOf(level)].filter((o) => o.day >= from).slice(-ACCEL_CONTROL.minSamples);
  return xs.length < ACCEL_CONTROL.minSamples || failRate(xs) <= limit;
}

function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Une carte sur `probeEvery` est encore essayée à un palier suspendu (choix déterministe par carte). */
export function isProbe(cardId: string, level: 14 | 30): boolean {
  return hash(`${cardId}|${level}`) % ACCEL_CONTROL.probeEvery === 0;
}

/** Palier retenu pour une carte au point de décision : maîtrise de la notion, puis contrôle automatique. */
export function chooseTarget(level: NotionLevel, samples: AccelSamples, cardId: string, today: string): AccelMark {
  const wanted: AccelMark = level === 'perfect' ? 30 : level === 'good' ? 14 : 0;
  const steps: (14 | 30)[] = wanted === 30 ? [30, 14] : wanted === 14 ? [14] : [];
  for (const L of steps) if (levelAllowed(samples, L, today) || isProbe(cardId, L)) return L;
  return 0;
}

/** Résultat à conserver quand une carte marquée reçoit l'évaluation qui efface sa marque (sinon null). */
export function outcomeOf(prev: ReviewState | undefined, after: ReviewState | undefined, rating: Rating, today: string): AccelOutcome | null {
  if (!prev || prev.accel === undefined) return null;
  // Marque conservée (révision anticipée réussie) : le résultat viendra avec l'évaluation suivante
  if (after && after.accel !== undefined) return null;
  return { day: today, level: prev.accel, failed: rating === 'again' };
}

/**
 * Vrai si l'évaluation porte sur la question actuelle d'une carte (Card.historyFrom). Lot B : le champ `questionFrom`
 * de l'évaluation fait foi ; à défaut (évaluations antérieures), la date de l'évaluation.
 */
export function sameQuestion(e: Pick<ReviewLogEntry, 'at' | 'questionFrom'>, historyFrom?: string): boolean {
  if (e.questionFrom !== undefined) return e.questionFrom === historyFrom;
  return historyFrom === undefined || e.at >= historyFrom;
}

/** Historique individuel d'une carte : évaluations de sa question actuelle (questions remplacées exclues). */
export function individualHistory<T extends Pick<ReviewLogEntry, 'at' | 'questionFrom'>>(entries: readonly T[], historyFrom?: string): T[] {
  return entries.filter((e) => sameQuestion(e, historyFrom));
}

/**
 * Compatibilité (correction I4) : cartes dont la progression a été réinitialisée avant la v1.3, reconnues à ce
 * qu'elles n'ont pas d'état alors que leur historique contient des évaluations effectives (avant la v1.3, toute
 * évaluation créait un état). Leur ancienne question est inconnue : ses évaluations ne comptent ni pour la carte
 * (Card.historyFrom, postérieur à toutes ses évaluations) ni pour une notion (pas de notion attribuée), plutôt que
 * d'inventer des preuves. Renvoie, pour chacune, la valeur de historyFrom.
 */
export function legacyResets(
  cards: Iterable<{ cardId: string; historyFrom?: string }>,
  hasState: (cardId: string) => boolean,
  entries: Iterable<Pick<ReviewLogEntry, 'cardId' | 'at' | 'noEffect'>>,
  now: string,
): Map<string, string> {
  const candidates = new Set<string>();
  for (const c of cards) if (c.historyFrom === undefined && !hasState(c.cardId)) candidates.add(c.cardId);
  const last = new Map<string, string>();
  for (const e of entries) {
    if (e.noEffect || !candidates.has(e.cardId)) continue;
    const prev = last.get(e.cardId);
    if (prev === undefined || e.at > prev) last.set(e.cardId, e.at);
  }
  const out = new Map<string, string>();
  for (const [id, at] of last) {
    const after = new Date(Date.parse(at) + 1).toISOString();
    out.set(id, Number.isNaN(Date.parse(at)) || now > after ? now : after);
  }
  return out;
}
