import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import 'katex/dist/katex.min.css';
import './styles.css';
import './theme/seasons.css';
import { initPwa } from './pwa/register';
import { applyAppearance, cachedAppearance } from './settings/preferences';
import { prepareSeason, watchSeason } from './theme/season';
import { App } from './ui/App';

// Lot 4 : application installable et hors connexion (service worker dans la version construite uniquement)
initPwa();
// Lot 4 : thème et taille du texte appliqués avant le premier affichage
const look = cachedAppearance();
if (look) applyAppearance(look);

const root = document.getElementById('root');
if (!root) throw new Error('Élément #root introuvable');
const render = () =>
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );

// Lot E : habillage saisonnier évalué avant le premier affichage, puis réévalué au retour au premier plan et au
// changement de jour. La version de revue (VITE_REVUE=1, jamais publiée) peut simuler une date pour la seule saison.
const qa = import.meta.env.VITE_REVUE === '1' ? import('./theme/reviewPanel').then((m) => m.initReviewClock()) : Promise.resolve();
qa.then(prepareSeason)
  .catch(() => undefined)
  .finally(() => {
    render();
    watchSeason();
    if (import.meta.env.VITE_REVUE === '1') void import('./theme/reviewPanel').then((m) => m.mountReviewPanel());
  });
