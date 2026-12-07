// Lot E : composants de décor saisonnier. Hors saison (thème par défaut), ils ne rendent rien : aucune trace
// dans la page. Les dessins sont des chaînes SVG fixes du dépôt (maquettes figées), décoratives (aria-hidden),
// sans interaction (pointer-events: none dans theme/seasons.css).
import { useSyncExternalStore, type ReactNode } from 'react';
import type { MarkKey, NavKey, SeasonArt } from './art/types';
import { getSeason, seasonArt, subscribeSeason, type Season } from './season';

export function useSeason(): Season | null {
  return useSyncExternalStore(subscribeSeason, getSeason, () => null);
}

export function useSeasonArt(): { season: Season | null; art: SeasonArt | null } {
  const season = useSeason();
  return { season, art: seasonArt(season) };
}

/** Ordre des 10 icônes de matières des maquettes (Droit public… Histoire et géographie). */
export const SUBJECT_MARKS: readonly MarkKey[] = ['biscuit', 'macaron', 'choc', 'cane', 'sweet', 'cookie', 'cupcake', 'ginger', 'donut', 'eclair'];
/** Rangées d'un niveau plus profond (maquettes : page d'une matière). */
export const ROW_MARKS: readonly MarkKey[] = ['cookie', 'biscuit', 'choc', 'macaron'];

/** Icône de la n-ième matière de la bibliothèque : 10 dessins distincts, attribués dans l'ordre d'affichage. */
export function subjectMark(index: number): MarkKey {
  return SUBJECT_MARKS[((index % SUBJECT_MARKS.length) + SUBJECT_MARKS.length) % SUBJECT_MARKS.length]!;
}

function Svg({ svg, className }: { svg: string; className: string }) {
  return <span className={className} aria-hidden="true" dangerouslySetInnerHTML={{ __html: svg }} />;
}

/** Petite marque 44 × 44 (taille donnée par la classe). */
export function Mark({ name, className = '' }: { name: MarkKey; className?: string }) {
  const { art } = useSeasonArt();
  if (!art) return null;
  return <Svg svg={art.marks[name]} className={`s-art s-mark ${className}`.trim()} />;
}

/** Plusieurs marques groupées (en-têtes d'écran). */
export function Marks({ names, className = '' }: { names: readonly MarkKey[]; className?: string }) {
  const { art } = useSeasonArt();
  if (!art || names.length === 0) return null;
  return (
    <span className={`s-art s-marks ${className}`.trim()} aria-hidden="true">
      {names.map((n, i) => (
        <span key={i} className={`s-mark s-mark-${i + 1}`} dangerouslySetInnerHTML={{ __html: art.marks[n] }} />
      ))}
    </span>
  );
}

export function NavArt({ name }: { name: NavKey }) {
  const { art } = useSeasonArt();
  if (!art) return null;
  return <Svg svg={art.nav[name]} className="s-art s-nav" />;
}

type Piece = 'hero' | 'bilan' | 'pause' | 'qcm' | 'open' | 'day';
export function SeasonPiece({ piece, className = '' }: { piece: Piece; className?: string }) {
  const { art } = useSeasonArt();
  if (!art) return null;
  return <Svg svg={art[piece]} className={`s-art s-${piece} ${className}`.trim()} />;
}

/** Icône de matière d'une carte (même dessin que dans la bibliothèque), d'après la liste ordonnée des matières. */
export function subjectMarkOf(subjects: readonly { label: string }[], label: string): MarkKey {
  const i = subjects.findIndex((s) => s.label === label);
  return i < 0 ? 'biscuit' : subjectMark(i);
}

/**
 * Décor intérieur de la bulle d'une carte (QCM ou question ouverte) et petite marque du coin, identiques pendant la
 * séance, dans la correction détaillée et dans la fiche de carte.
 */
export function CardDecor({ mcq, corner = true }: { mcq: boolean; corner?: boolean }) {
  const { art } = useSeasonArt();
  if (!art) return null;
  return (
    <>
      <Svg svg={art[mcq ? 'qcm' : 'open']} className={`s-art s-card-decor ${mcq ? 's-qcm' : 's-open'}`} />
      {corner && <Svg svg={art.marks[mcq ? 'cookie' : 'donut']} className="s-art s-mark card-mark" />}
    </>
  );
}

/**
 * Bulle saisonnière autour d'une question qui n'en a pas hors saison (correction en fin de test) : même décor que
 * pendant la séance. Hors saison, le contenu est rendu tel quel, sans élément supplémentaire.
 */
export function SeasonBubble({ mcq, children }: { mcq: boolean; children: ReactNode }) {
  const season = useSeason();
  if (!season) return <>{children}</>;
  return (
    <div className="season-bubble" data-format={mcq ? 'mcq' : 'open'}>
      <CardDecor mcq={mcq} />
      {children}
    </div>
  );
}

/** Pause d'une séance : tasse gourmande (Noël) ou éclat (Réveillon) et petite marque. */
export function PauseArt() {
  const { art } = useSeasonArt();
  if (!art) return null;
  return (
    <span className="s-art pause-art" aria-hidden="true">
      <span className="s-pause" dangerouslySetInnerHTML={{ __html: art.pause }} />
      <span className="s-mark" dangerouslySetInnerHTML={{ __html: art.marks.cookie }} />
    </span>
  );
}
