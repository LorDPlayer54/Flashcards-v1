// Lot E : jeux de dessins d'un habillage saisonnier (chaînes SVG reprises des maquettes figées).
export type NavKey = 'home' | 'library' | 'review' | 'stats' | 'more';

/**
 * Petites marques 44 × 44 des maquettes. Les clés sont les noms techniques des maquettes (hérités de Noël gourmand) :
 * en Réveillon, la même clé désigne un dessin du Réveillon (étoile, cadeau, horloge…), jamais une pâtisserie.
 */
export type MarkKey =
  | 'biscuit'
  | 'macaron'
  | 'choc'
  | 'cane'
  | 'sweet'
  | 'cookie'
  | 'cupcake'
  | 'ginger'
  | 'donut'
  | 'eclair'
  | 'truffle'
  | 'marshmallow';

export interface SeasonArt {
  nav: Record<NavKey, string>;
  marks: Record<MarkKey, string>;
  /** Bandeau de l'accueil */
  hero: string;
  /** Bilans du test et de la révision */
  bilan: string;
  /** Pause d'une séance */
  pause: string;
  /** Décor intérieur de la bulle d'un QCM */
  qcm: string;
  /** Décor intérieur de la bulle d'une question ouverte */
  open: string;
  /** Marque d'un jour révisé dans « Ma régularité » */
  day: string;
}
