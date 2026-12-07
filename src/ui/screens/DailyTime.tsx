// v1.3 (lot A) : « Combien de temps voulez-vous réviser par jour ? ». Seul réglage de l'algorithme.
//  - Au premier lancement (nouvel utilisateur) et à la première ouverture après la mise à jour (utilisateur
//    existant) : écran obligatoire, aucune durée cochée d'avance (décision d'Al du 7 décembre 2026).
//  - Dans Plus : même choix, enregistré dès qu'il est fait.
// Habillage provisoire avec les composants actuels ; l'habillage final viendra avec le lot d'interface.
import { useState } from 'react';
import { DAILY_MINUTES_CHOICES, DAILY_MINUTES_MAX, DAILY_MINUTES_MIN, dailyMinutesError, formatMinutes } from '../../review/dailyTime';
import { errorMessage, TopBar } from '../components/common';

const short = (n: number) => (n < 60 ? `${n} min` : formatMinutes(n));

/** Choix de la durée : propositions et saisie libre. `value` null : rien n'est sélectionné. */
export function DailyTimePicker({ value, onChoose, disabled }: { value: number | null; onChoose: (n: number) => void; disabled?: boolean }) {
  const preset = value !== null && (DAILY_MINUTES_CHOICES as readonly number[]).includes(value);
  const [other, setOther] = useState(value !== null && !preset);
  const [input, setInput] = useState(value !== null && !preset ? String(value) : '');
  const [error, setError] = useState<string | null>(null);
  const submitOther = () => {
    const n = Number(input.trim() === '' ? NaN : input);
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
            aria-pressed={!other && value === n}
            disabled={disabled}
            onClick={() => {
              setOther(false);
              setError(null);
              onChoose(n);
            }}
          >
            {short(n)}
          </button>
        ))}
        <button type="button" aria-pressed={other} disabled={disabled} onClick={() => setOther(true)}>
          Autre durée
        </button>
      </div>
      {other && (
        <div className="quota-control">
          <label htmlFor="daily-minutes">Nombre de minutes par jour</label>
          <input
            id="daily-minutes"
            className="input"
            type="number"
            inputMode="numeric"
            min={DAILY_MINUTES_MIN}
            max={DAILY_MINUTES_MAX}
            value={input}
            disabled={disabled}
            aria-invalid={error !== null}
            onChange={(e) => setInput(e.target.value)}
            onBlur={() => input.trim() !== '' && submitOther()}
            onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
          />
        </div>
      )}
      {error && (
        <p className="help" role="alert">
          {error}
        </p>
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
          {busy ? 'Enregistrement…' : choice === null ? 'Choisissez une durée' : `Valider : ${formatMinutes(choice)} par jour`}
        </button>
      </section>
    </div>
  );
}
