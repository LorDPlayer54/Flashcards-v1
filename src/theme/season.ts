// Lot E : habillages saisonniers de fin 2026 (Noël gourmand V10, Réveillon V2). Couche exclusivement visuelle :
// ce module ne lit ni n'écrit aucune donnée (ni IndexedDB, ni réglage) et ne modifie aucun traitement.
//
// Calendrier validé pour 2026/2027 uniquement (pas de récurrence annuelle) :
//  - Noël gourmand V10 jusqu'au 29 décembre 2026 inclus (à partir du 1er décembre 2026, début de la campagne) ;
//  - Réveillon V2 les 30 et 31 décembre 2026 ;
//  - thème par défaut de Flashcard à partir du 1er janvier 2027 00:00, sans élément résiduel.
// La saison est la deuxième dimension de l'apparence : elle ne modifie jamais la préférence Auto / Clair / Sombre.
// Elle est réévaluée au démarrage, au retour au premier plan et au changement de jour (même mécanisme que les
// échéances : review/dayWatch.ts), d'après la date locale de l'appareil (review/schedule.ts : localDay).
import { watchLocalDay, type DayWatchEnv } from '../review/dayWatch';
import { localDay } from '../review/schedule';
import { refreshThemeColor } from '../settings/preferences';
import type { SeasonArt } from './art/types';

export type Season = 'noel' | 'reveillon';

export interface SeasonPeriod {
  season: Season;
  /** Premier jour, AAAA-MM-JJ (date locale) */
  from: string;
  /** Dernier jour inclus, AAAA-MM-JJ (date locale) */
  to: string;
}

export const SEASON_CALENDAR: readonly SeasonPeriod[] = [
  { season: 'noel', from: '2026-12-01', to: '2026-12-29' },
  { season: 'reveillon', from: '2026-12-30', to: '2026-12-31' },
];

/**
 * Reconduction annuelle des mêmes dates (proposée dans le plan des lots, non retenue par la règle figée du
 * 6 décembre 2026 : « ne pas supposer une récurrence annuelle sans demande explicite »). À décider par Al :
 * passer cette constante à true suffit, rien d'autre ne change.
 */
export const SEASONS_EVERY_YEAR = false;

/** Saison d'un jour local (AAAA-MM-JJ), ou null : thème par défaut. */
export function seasonOfDay(day: string, everyYear: boolean = SEASONS_EVERY_YEAR): Season | null {
  for (const p of SEASON_CALENDAR) {
    if (everyYear ? day.slice(5) >= p.from.slice(5) && day.slice(5) <= p.to.slice(5) : day >= p.from && day <= p.to) return p.season;
  }
  return null;
}

/** Année annoncée par le bandeau du Réveillon : « Cap sur 2027. » les 30 et 31 décembre 2026. */
export function capYear(d: Date): number {
  return d.getFullYear() + 1;
}

export function seasonAt(d: Date): Season | null {
  return seasonOfDay(localDay(d));
}

// ---------- Horloge ----------
// En production, l'horloge est celle de l'appareil. La version de revue (VITE_REVUE=1) peut décaler cette horloge
// pour la seule saison (jamais pour les révisions ni les données) : voir theme/reviewPanel.tsx.
let clockOffsetMs = 0;
export function seasonNow(): Date {
  return new Date(Date.now() + clockOffsetMs);
}
/** Réservé à la version de revue. */
export function setSeasonClockOffset(ms: number): void {
  clockOffsetMs = ms;
}

// ---------- Dessins (chargés à la demande : aucun octet saisonnier n'est lu hors saison) ----------
const loaded = new Map<Season, SeasonArt>();
export function loadSeasonArt(season: Season): Promise<SeasonArt> {
  const done = loaded.get(season);
  if (done) return Promise.resolve(done);
  const mod = season === 'noel' ? import('./art/noel') : import('./art/reveillon');
  return mod.then((m) => {
    loaded.set(season, m.ART);
    return m.ART;
  });
}
export function seasonArt(season: Season | null): SeasonArt | null {
  return season ? (loaded.get(season) ?? null) : null;
}

// ---------- État courant et abonnements (lus par useSeason) ----------
let current: Season | null = null;
const listeners = new Set<() => void>();

export function getSeason(): Season | null {
  return current;
}
export function subscribeSeason(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Pose ou retire l'attribut data-season et ajuste la barre ; ne touche pas à data-theme ni data-text. */
export function applySeasonToDocument(season: Season | null, doc: Document | undefined = globalThis.document): void {
  if (!doc) return;
  const root = doc.documentElement;
  if (season) root.dataset.season = season;
  else delete root.dataset.season;
  refreshThemeColor(doc);
}

let requested: Season | null = null;
function setSeason(season: Season | null): Promise<void> {
  requested = season;
  const commit = () => {
    if (requested !== season) return; // une demande plus récente l'emporte
    current = season;
    applySeasonToDocument(season);
    listeners.forEach((l) => l());
  };
  if (!season) {
    commit();
    return Promise.resolve();
  }
  // Les dessins sont chargés avant de basculer : jamais de saison affichée à moitié
  return loadSeasonArt(season).then(commit, commit);
}

/** Évalue la saison immédiatement (avant le premier affichage). */
export function prepareSeason(): Promise<void> {
  return setSeason(seasonAt(seasonNow()));
}

/** Réévalue la saison au retour au premier plan et au changement de jour. Renvoie la fonction d'arrêt. */
export function watchSeason(env?: Partial<DayWatchEnv>): () => void {
  const full: DayWatchEnv = {
    now: env?.now ?? seasonNow,
    targets: env?.targets ?? [document, window],
    setTimer: env?.setTimer ?? ((fn, ms) => window.setTimeout(fn, ms)),
    clearTimer: env?.clearTimer ?? ((h) => window.clearTimeout(h as number)),
  };
  const check = () => {
    const s = seasonAt(full.now());
    if (s !== requested) void setSeason(s);
  };
  // Retour au premier plan : réévaluation systématique (la date a pu changer pendant la veille)
  const stopDay = watchLocalDay(localDay(full.now()), check, full);
  for (const t of full.targets) for (const e of ['visibilitychange', 'focus', 'pageshow']) t.addEventListener(e, check);
  check();
  return () => {
    stopDay();
    for (const t of full.targets) for (const e of ['visibilitychange', 'focus', 'pageshow']) t.removeEventListener(e, check);
  };
}

/** Réservé à la version de revue : réévaluation forcée après un décalage de l'horloge. */
export function reevaluateSeason(): Promise<void> {
  return setSeason(seasonAt(seasonNow()));
}
