// v1.3 (lot D) : état « Révision du jour terminée » (accueil et préparation des révisions). Le test libre reste proposé ;
// aucune invitation à continuer la révision (décision d'Al du 7 décembre 2026).
import type { ReactNode } from 'react';
import { formatMinutes } from '../../review/dailyTime';

export function DayDone({ minutes, children }: { minutes: number; children?: ReactNode }) {
  return (
    <div className="day-done">
      <div className="day-done-head" role="status">
        <span className="day-done-mark" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 12.5l4.2 4.2L19 7" />
          </svg>
        </span>
        <div>
          <p className="day-done-title">Révision du jour terminée</p>
          <p className="day-done-sub">Vous avez fait vos {formatMinutes(minutes)} de révision aujourd'hui. Rendez-vous demain.</p>
        </div>
      </div>
      {children}
    </div>
  );
}
