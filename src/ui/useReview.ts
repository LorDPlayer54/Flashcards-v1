// Lecture des états de mémorisation et du contexte du jour pour les écrans (lot 2).
// v0.2.1 : la date de référence suit le jour local (changement de jour détecté, voir review/dayWatch.ts).
// v1.3 : la séance se règle sur le temps de révision par jour ; les minutes déjà utilisées sont comptées d'après
// l'historique du jour (voir review/queue.ts, dayContext).
import { useCallback, useEffect, useState } from 'react';
import type { CardMeta } from '../domain/types';
import { watchLocalDay } from '../review/dayWatch';
import type { DayContext } from '../review/queue';
import { localDay, type ReviewState } from '../review/schedule';
import { loadDayContext, loadReviewStates } from '../storage/repo';
import { useApp } from './AppContext';
import { errorMessage } from './components/common';

export interface ReviewData {
  states: Map<string, ReviewState>;
  /** v1.3 : temps du jour, minutes restantes, nouvelles cartes déjà vues, cartes ratées en test libre */
  ctx: DayContext;
  /** Date locale utilisée pour les calculs d'échéance */
  today: string;
}

/** Jour local courant, mis à jour au passage de minuit et au retour au premier plan. */
export function useLocalDay(): string {
  const [day, setDay] = useState(() => localDay());
  useEffect(
    () =>
      watchLocalDay(localDay(), setDay, {
        now: () => new Date(),
        targets: [document, window],
        setTimer: (fn, ms) => window.setTimeout(fn, ms),
        clearTimer: (h) => window.clearTimeout(h as number),
      }),
    [],
  );
  return day;
}

export function useReviewData(): {
  data: ReviewData | null;
  error: string | null;
  reload: () => void;
  /** v0.3.0-a2 : bibliothèque (projection `metas`) pour laquelle la dernière lecture s'est terminée, avec ou sans erreur */
  loadedFor: readonly CardMeta[] | null;
} {
  const { db, metas, dailyMinutes } = useApp();
  const today = useLocalDay();
  const [data, setData] = useState<ReviewData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [loadedFor, setLoadedFor] = useState<readonly CardMeta[] | null>(null);

  useEffect(() => {
    let alive = true;
    setError(null);
    loadReviewStates(db)
      .then(async (states) => ({ states, ctx: await loadDayContext(db, today, dailyMinutes ?? 0, states) }))
      .then(({ states, ctx }) => {
        if (!alive) return;
        setData({ states, ctx, today });
        setLoadedFor(metas);
      })
      .catch((e: unknown) => {
        if (!alive) return;
        setError(errorMessage(e));
        setLoadedFor(metas);
      });
    return () => {
      alive = false;
    };
    // metas : relecture après un import ou une suppression ; today : changement de jour
  }, [db, metas, today, attempt, dailyMinutes]);

  const reload = useCallback(() => setAttempt((a) => a + 1), []);
  // Après un changement de jour, les données de la veille ne sont jamais affichées pendant le rechargement
  return { data: data && data.today === today ? data : null, error, reload, loadedFor };
}

/** Date AAAA-MM-JJ lisible en français, ex. « lundi 2 novembre 2026 ». */
export function formatDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}
