// v1.3 (lot A) : temps de révision par jour, seul réglage de l'algorithme (décision d'Al du 7 décembre 2026).
// Choisi par l'utilisateur au premier lancement (nouvel utilisateur) ou à la première ouverture après la mise à jour
// (utilisateur existant), sans valeur proposée d'avance ; modifiable ensuite dans Plus. Le temps est estimé à
// 1 minute par passage de carte. L'ancien réglage « Nouvelles cartes par jour » (clé newCardsPerDay) n'est plus lu ;
// sa valeur reste en base et dans les sauvegardes.

export const DAILY_MINUTES_KEY = 'dailyMinutes';
export const DAILY_MINUTES_MIN = 5;
export const DAILY_MINUTES_MAX = 240;
/** Choix proposés (aucun n'est sélectionné d'avance) ; une autre durée peut être saisie */
export const DAILY_MINUTES_CHOICES = [15, 30, 45, 60] as const;

/** Valeur enregistrée valide, ou null (jamais choisie, ou invalide : la question est alors posée). */
export function parseDailyMinutes(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= DAILY_MINUTES_MIN && v <= DAILY_MINUTES_MAX ? v : null;
}

/** Message d'erreur pour une saisie libre, ou null si elle est valide. */
export function dailyMinutesError(v: number): string | null {
  if (!Number.isInteger(v) || v < DAILY_MINUTES_MIN || v > DAILY_MINUTES_MAX)
    return `Saisissez un nombre entier de minutes entre ${DAILY_MINUTES_MIN} et ${DAILY_MINUTES_MAX}.`;
  return null;
}

/** « 45 minutes », « 1 h », « 1 h 30 » */
export function formatMinutes(n: number): string {
  if (n < 60) return `${n} minute${n > 1 ? 's' : ''}`;
  const h = Math.floor(n / 60);
  const m = n % 60;
  return m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`;
}
