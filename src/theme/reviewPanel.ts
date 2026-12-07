// Lot E : simulateur de date de la VERSION DE REVUE uniquement (npm run build:revue, VITE_REVUE=1).
// Absent de la version publiée : main.tsx ne l'importe que si VITE_REVUE vaut « 1 » (code retiré à la construction).
// Il décale l'horloge de la seule saison (theme/season.ts) : les révisions, échéances et données restent sur la date
// réelle de l'appareil. Rien n'est écrit dans IndexedDB ; le décalage est gardé pour l'onglet (sessionStorage).
// L'aperçu Clair / Sombre du panneau est temporaire (attribut de la page) et ne modifie pas la préférence enregistrée.
import { reevaluateSeason, seasonNow, setSeasonClockOffset, getSeason, subscribeSeason } from './season';

const KEY = 'flashcard-revue:decalage';
const PRESETS: [string, string | null][] = [
  ['Date réelle', null],
  ['15/12 12:00', '2026-12-15T12:00:00'],
  ['29/12 23:59', '2026-12-29T23:59:00'],
  ['30/12 00:00', '2026-12-30T00:00:00'],
  ['31/12 23:59', '2026-12-31T23:59:00'],
  ['01/01 00:00', '2027-01-01T00:00:00'],
  ['02/01 12:00', '2027-01-02T12:00:00'],
];
const NAMES: Record<string, string> = { noel: 'Noël gourmand V10', reveillon: 'Réveillon V2' };

function readOffset(): number {
  // ?saison-date=2026-12-29T23:59 (heure locale) dans l'adresse, sinon le décalage de l'onglet
  const q = new URLSearchParams(window.location.search).get('saison-date');
  if (q) {
    const t = new Date(q).getTime();
    if (Number.isFinite(t)) return t - Date.now();
  }
  const v = Number(sessionStorage.getItem(KEY));
  return Number.isFinite(v) ? v : 0;
}

export function initReviewClock(): void {
  const off = readOffset();
  sessionStorage.setItem(KEY, String(off));
  setSeasonClockOffset(off);
}

function setTarget(iso: string | null): void {
  // le choix du panneau remplace une date passée dans l'adresse (un rechargement garde ce choix)
  const url = new URL(window.location.href);
  if (url.searchParams.has('saison-date')) {
    url.searchParams.delete('saison-date');
    window.history.replaceState(window.history.state, '', url);
  }
  const off = iso ? new Date(iso).getTime() - Date.now() : 0;
  sessionStorage.setItem(KEY, String(off));
  setSeasonClockOffset(off);
  void reevaluateSeason();
}

export function mountReviewPanel(): void {
  const style = document.createElement('style');
  style.textContent = PANEL_CSS;
  document.head.appendChild(style);
  const box = document.createElement('div');
  box.className = 'revue-panel';
  box.setAttribute('role', 'region');
  box.setAttribute('aria-label', 'Version de revue : simulateur de date des saisons');
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'revue-toggle';
  const body = document.createElement('div');
  body.className = 'revue-body';
  body.hidden = true;
  toggle.addEventListener('click', () => {
    body.hidden = !body.hidden;
    toggle.setAttribute('aria-expanded', String(!body.hidden));
  });
  toggle.setAttribute('aria-expanded', 'false');
  const presets = document.createElement('div');
  presets.className = 'revue-row';
  for (const [label, iso] of PRESETS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.addEventListener('click', () => setTarget(iso));
    presets.appendChild(b);
  }
  const looks = document.createElement('div');
  looks.className = 'revue-row';
  for (const [label, theme] of [['Auto', null], ['Clair', 'light'], ['Sombre', 'dark']] as const) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = `Aperçu ${label}`;
    b.addEventListener('click', () => {
      if (theme) document.documentElement.dataset.theme = theme;
      else delete document.documentElement.dataset.theme;
    });
    looks.appendChild(b);
  }
  const note = document.createElement('p');
  note.textContent = "Version de revue : la date simulée ne concerne que l'habillage. Révisions et données suivent la date réelle.";
  body.append(presets, looks, note);
  box.append(toggle, body);
  document.body.appendChild(box);

  const fmt = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const refresh = () => {
    const s = getSeason();
    toggle.textContent = `Revue · ${fmt.format(seasonNow())} · ${s ? NAMES[s] : 'thème par défaut'}`;
  };
  refresh();
  subscribeSeason(refresh);
  window.setInterval(refresh, 1000);
}

const PANEL_CSS = `
.revue-panel {
  position: fixed;
  z-index: 60;
  top: calc(6px + var(--safe-t));
  right: 6px;
  max-width: min(330px, calc(100vw - 12px));
  font-size: 12px;
}
.revue-toggle {
  display: block;
  margin-left: auto;
  padding: 5px 9px;
  border: 1px solid #8a8a8a;
  border-radius: 999px;
  background: rgba(20, 20, 20, 0.78);
  color: #fff;
  font: inherit;
  font-weight: 700;
}
.revue-body {
  margin-top: 6px;
  padding: 10px;
  border: 1px solid #8a8a8a;
  border-radius: 12px;
  background: rgba(20, 20, 20, 0.9);
  color: #fff;
}
.revue-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 8px;
}
.revue-row button {
  padding: 6px 8px;
  border: 1px solid #aaa;
  border-radius: 8px;
  background: #fff;
  color: #111;
  font: inherit;
}
.revue-body p {
  margin: 0;
  line-height: 1.4;
}
`;
