// v1.3 (lot A) : « Combien de temps voulez-vous réviser par jour ? ». Seul réglage de l'algorithme.
//  - Au premier lancement (nouvel utilisateur) et à la première ouverture après la mise à jour (utilisateur
//    existant) : écran obligatoire, aucune durée cochée d'avance (décision d'Al du 7 décembre 2026).
//  - Dans Plus : même choix, enregistré dès qu'il est fait.
// Habillage provisoire avec les composants actuels ; l'habillage final viendra avec le lot d'interface.
import { useState } from 'react';
import { DAILY_MINUTES_CHOICES, DAILY_MINUTES_MAX, DAILY_MINUTES_MIN, dailyMinutesError } from '../../review/dailyTime';
import { errorMessage, TopBar } from '../components/common';

/** 12 décembre 2026 (retour d'Al) : une seule unité sur cet écran, la minute, jusqu'à la confirmation. */
export const minutesLabel = (n: number) => `${n} minute${n > 1 ? 's' : ''}`;
const STEP = 5;

/**
 * Choix de la durée : propositions en minutes et « Autre durée ». La saisie n'apparaît qu'après un appui sur « Autre durée »,
 * entre un bouton − et un bouton + de même hauteur. `value` null : rien n'est choisi.
 */
export function DailyTimePicker({ value, onChoose, disabled }: { value: number | null; onChoose: (n: number) => void; disabled?: boolean }) {
  const preset = value !== null && (DAILY_MINUTES_CHOICES as readonly number[]).includes(value);
  const custom = value !== null && !preset;
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const typed = input.trim() === '' ? null : Number(input);
  const base = typed !== null && Number.isFinite(typed) ? typed : null;
  const choose = (n: number) => {
    setInput(String(n));
    setError(null);
    onChoose(n);
  };
  const step = (dir: 1 | -1) => {
    const raw = base === null ? DAILY_MINUTES_MIN : dir > 0 ? Math.floor(base / STEP) * STEP + STEP : Math.ceil(base / STEP) * STEP - STEP;
    choose(Math.min(DAILY_MINUTES_MAX, Math.max(DAILY_MINUTES_MIN, raw)));
  };
  const submit = () => {
    const n = Number(input);
    const e = dailyMinutesError(n);
    setError(e);
    if (!e) onChoose(n);
  };
  return (
    <div className="daily-time-picker">
      <div className="quickset" role="group" aria-label="Durées proposées">
        {DAILY_MINUTES_CHOICES.map((n) => (
          <button
            key={n}
            type="button"
            aria-pressed={!open && value === n}
            disabled={disabled}
            onClick={() => {
              setOpen(false);
              setError(null);
              onChoose(n);
            }}
          >
            {n} min
          </button>
        ))}
        <button
          type="button"
          aria-pressed={open || custom}
          aria-expanded={open}
          aria-controls="daily-minutes-row"
          disabled={disabled}
          onClick={() => {
            if (open) {
              setOpen(false);
              setError(null);
              return;
            }
            // Point de départ : la durée déjà choisie, à ajuster
            setInput(value !== null ? String(value) : '');
            setError(null);
            setOpen(true);
          }}
        >
          {custom && !open ? `Autre durée : ${value} min` : 'Autre durée'}
        </button>
      </div>
      {open && (
        <>
          <div className="quota-row" id="daily-minutes-row">
            <button
              type="button"
              className="quota-step"
              aria-label={`${STEP} minutes de moins`}
              disabled={disabled || base === null || base <= DAILY_MINUTES_MIN}
              onClick={() => step(-1)}
            >
              −
            </button>
            <div className="quota-control unit-field">
              <input
                id="daily-minutes"
                className="input"
                type="number"
                inputMode="numeric"
                aria-label="Minutes par jour"
                min={DAILY_MINUTES_MIN}
                max={DAILY_MINUTES_MAX}
                step={STEP}
                value={input}
                disabled={disabled}
                aria-invalid={error !== null}
                aria-describedby="daily-minutes-hint"
                onChange={(e) => {
                  setInput(e.target.value);
                  setError(null);
                }}
                onBlur={() => input.trim() !== '' && submit()}
                onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
              />
              <span className="unit" aria-hidden="true">
                min
              </span>
            </div>
            <button
              type="button"
              className="quota-step"
              aria-label={`${STEP} minutes de plus`}
              disabled={disabled || (base !== null && base >= DAILY_MINUTES_MAX)}
              onClick={() => step(1)}
            >
              +
            </button>
          </div>
          {error ? (
            <p id="daily-minutes-hint" className="help" role="alert">
              {error}
            </p>
          ) : (
            <p id="daily-minutes-hint" className="unit-hint">
              De {DAILY_MINUTES_MIN} à {DAILY_MINUTES_MAX} minutes.
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** Écran bloquant du premier lancement (ou de la première ouverture après la mise à jour). */
export function DailyTimeQuestion({ onSave }: { onSave: (n: number) => Promise<void> }) {
  const [choice, setChoice] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    if (choice === null || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onSave(choice);
    } catch (e) {
      setBusy(false);
      setError(`Choix non enregistré : ${errorMessage(e)}. Vous pouvez réessayer.`);
    }
  };
  return (
    <div className="page daily-time">
      <TopBar eyebrow="Flashcard" title="Votre temps de révision" />
      <section className="card-block">
        <h2 className="panel-title">Combien de temps voulez-vous réviser par jour ?</h2>
        <p className="muted small">
          Chaque jour, l'application vous propose de quoi remplir ce temps, en une ou plusieurs séances. Vous pourrez le modifier à tout moment dans
          Plus.
        </p>
        <DailyTimePicker value={choice} onChoose={setChoice} disabled={busy} />
        {error && <p className="notice error">{error}</p>}
        <button type="button" className="btn primary block" disabled={choice === null || busy} onClick={() => void save()}>
          {busy ? 'Enregistrement…' : choice === null ? 'Choisissez une durée' : `Valider : ${minutesLabel(choice)} par jour`}
        </button>
      </section>
    </div>
  );
}
