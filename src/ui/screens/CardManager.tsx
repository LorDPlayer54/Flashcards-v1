// Version 1.3.0 : « Créer ou modifier des cartes » (Plus › Gestion des cartes).
// Création d'une carte, recherche par mot-clé (moteur de recherche existant) et parcours Matière › Thème › Leçon › Notion
// identique à la bibliothèque ; chaque carte s'ouvre directement dans le formulaire de modification. L'état de l'écran
// (niveau, recherche) est porté par l'adresse : le retour après enregistrement le retrouve tel quel.
import { useEffect, useMemo, useState } from 'react';
import type { Card } from '../../domain/types';
import { searchCardIds } from '../../library/search';
import { getCards } from '../../storage/repo';
import { breadcrumb, cardsDirectlyAt, LEVEL_LABELS, ROOT_ID, type Taxonomy, type TaxNode } from '../../taxonomy/tree';
import { Mark, ROW_MARKS, subjectMark } from '../../theme/SeasonArt';
import { useApp } from '../AppContext';
import { ErrorNotice, errorMessage, formatLabel, Icon, Monogram, plural, TopBar, useBackTo } from '../components/common';
import { monogramsFor } from '../monogram';
import { href, replaceHash, type Route } from '../router';
import { plainText } from '../../domain/text';

const PAGE = 30;
/** Retour après enregistrement d'une carte ouverte depuis cet écran (stockage de l'onglet, lu une fois) */
export const CARD_SAVED_KEY = 'flashcards-ena:cardSaved';

function takeSavedFlag(): string | null {
  try {
    const v = sessionStorage.getItem(CARD_SAVED_KEY);
    sessionStorage.removeItem(CARD_SAVED_KEY);
    return v;
  } catch {
    return null;
  }
}

export function cardsHref(nodeId: string, q?: string): string {
  return href('cards', { n: nodeId === ROOT_ID ? undefined : nodeId, q: q?.trim() ? q.trim() : undefined });
}

function summary(c: TaxNode): string {
  const kinds = new Set(c.children.map((x) => x.kind));
  const sub = c.children.length
    ? `${c.children.length} ${kinds.size === 1 ? LEVEL_LABELS[c.children[0]!.kind].toLowerCase() + (c.children.length > 1 ? 's' : '') : c.children.length > 1 ? 'éléments' : 'élément'} · `
    : '';
  return `${sub}${plural(c.total, 'carte', 'cartes')}`;
}

/** Matière et niveau le plus précis de la carte, ex. « Économie · Taux directeur » */
function shortPath(tax: Taxonomy, card: Card): string {
  const deepest = tax.byId.get(tax.pathOf.get(card.cardId)?.at(-1) ?? '')?.label;
  return deepest && deepest !== card.matiere ? `${card.matiere} · ${deepest}` : card.matiere;
}

function CardRow({ card, path }: { card: Card; path?: string }) {
  return (
    <li>
      <a className="list-row card-row edit-row" href={href(`card/${encodeURIComponent(card.cardId)}/edit`)} aria-label={`Modifier la carte : ${plainText(card.question)}`}>
        <span className="row-main">
          <span className="clamp">{plainText(card.question)}</span>
          <span className="row-sub">
            {formatLabel(card.formatQuestion)}
            {path ? ` · ${path}` : card.difficulte ? ` · ${card.difficulte}` : ''}
          </span>
        </span>
        <span className="edit-ico" aria-hidden="true">
          <Icon name="edit" />
        </span>
      </a>
    </li>
  );
}

export function CardManager({ route }: { route: Route }) {
  const { db, metas, tax } = useApp();
  const requested = route.query.get('n') ?? ROOT_ID;
  const node = tax.byId.get(requested) ?? tax.root;
  const isRoot = node.id === ROOT_ID;
  const appliedQuery = route.query.get('q') ?? '';
  const [query, setQuery] = useState(appliedQuery);
  const nav = useBackTo(href('more'), 'Plus');
  const monos = useMemo(() => monogramsFor(tax.root.children.map((c) => c.label)), [tax]);
  const [saved] = useState(takeSavedFlag);

  // Cartes affichées : résultats de recherche, ou cartes rattachées directement au niveau
  const direct = useMemo(() => (isRoot ? [] : cardsDirectlyAt(tax, metas, node.id).map((m) => m.cardId)), [tax, metas, node.id, isRoot]);
  const [found, setFound] = useState<string[] | null>(null);
  const [cards, setCards] = useState<Card[]>([]);
  const [shown, setShown] = useState(PAGE);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const searching = appliedQuery.trim() !== '';

  useEffect(() => {
    let alive = true;
    setFound(null);
    setShown(PAGE);
    if (!searching) return;
    searchCardIds(db, appliedQuery, { format: 'all' })
      .then((ids) => alive && setFound(isRoot ? ids : ids.filter((id) => tax.pathOf.get(id)?.includes(node.id))))
      .catch((e: unknown) => alive && setError(errorMessage(e)));
    return () => {
      alive = false;
    };
  }, [db, appliedQuery, searching, metas, tax, node.id, isRoot, attempt]);

  const ids = searching ? (found ?? []) : direct;
  useEffect(() => {
    let alive = true;
    setError(null);
    getCards(db, ids.slice(0, shown))
      .then((list) => alive && setCards(list))
      .catch((e: unknown) => alive && setError(errorMessage(e)));
    return () => {
      alive = false;
    };
  }, [db, ids.join('|'), shown, attempt]);

  const submit = () => replaceHash(cardsHref(node.id, query));
  const clear = () => {
    setQuery('');
    replaceHash(cardsHref(node.id));
  };
  const parent = node.parentId ? tax.byId.get(node.parentId) : undefined;
  const crumbs = breadcrumb(tax, node.id);

  return (
    <div className="page card-manager">
      {isRoot ? (
        <TopBar title="Créer ou modifier des cartes" eyebrow="Gestion des cartes" back={nav.back} backLabel={nav.backLabel} />
      ) : (
        <div className="top-row">
          <a className="back-link" href={cardsHref(parent?.id ?? ROOT_ID, appliedQuery)}>
            <Icon name="back" />
            {!parent || parent.id === ROOT_ID ? 'Toutes les matières' : parent.label}
          </a>
        </div>
      )}

      {!isRoot && (
        <section className="level-head">
          {crumbs.length > 2 && (
            <nav className="crumbs" aria-label="Fil d'Ariane">
              {crumbs.map((c, i) => (
                <span key={c.id}>
                  {i > 0 && <span className="crumb-sep">›</span>}
                  {i < crumbs.length - 1 ? <a href={cardsHref(c.id)}>{c.id === ROOT_ID ? 'Tout' : c.label}</a> : <span>{c.label}</span>}
                </span>
              ))}
            </nav>
          )}
          <p className="pretitle">{LEVEL_LABELS[node.kind]}</p>
          <h2 className="level-title">{node.label}</h2>
          <p className="muted small">{plural(node.total, 'carte', 'cartes')}</p>
        </section>
      )}

      {saved && (
        <p className="notice small saved-line" role="status">
          {saved === 'added' ? 'Carte ajoutée.' : 'Carte enregistrée.'}
        </p>
      )}

      <a className="btn primary block create-card" href={href('card/new', { n: isRoot ? undefined : node.id })}>
        <Icon name="edit" />
        {isRoot ? 'Créer une carte' : `Créer une carte dans « ${node.label} »`}
      </a>

      <form
        className="search-field"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Icon name="search" />
        <input
          type="search"
          inputMode="search"
          enterKeyHint="search"
          placeholder={isRoot ? 'Rechercher une carte par mot-clé' : `Rechercher dans « ${node.label} »`}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Rechercher une carte par mot-clé"
        />
        {query && (
          <button type="button" className="search-clear" onClick={clear} aria-label="Effacer la recherche">
            ×
          </button>
        )}
      </form>

      {error && <ErrorNotice message={`Impossible d'afficher les cartes : ${error}`} onRetry={() => setAttempt((a) => a + 1)} />}

      {searching ? (
        <section>
          <div className="section-head list-head">
            <h2 className="home-subtitle">Résultats</h2>
            <span className="muted small">{found === null ? 'Recherche…' : plural(found.length, 'carte', 'cartes')}</span>
          </div>
          {found !== null && found.length === 0 && <p className="muted">Aucune carte ne contient « {appliedQuery} ».</p>}
          <ul className="list">
            {cards.map((c) => (
              <CardRow key={c.cardId} card={c} path={shortPath(tax, c)} />
            ))}
          </ul>
        </section>
      ) : (
        <>
          {node.children.length > 0 && (
            <section>
              <div className="section-head list-head">
                <h2 className="home-subtitle">{isRoot ? 'Matières' : node.children.every((c) => c.kind === node.children[0]!.kind) ? `${LEVEL_LABELS[node.children[0]!.kind]}s` : 'Sous-niveaux'}</h2>
                <span className="muted small">{plural(node.children.length, 'élément', 'éléments')}</span>
              </div>
              <ul className="list">
                {node.children.map((c, i) => (
                  <li key={c.id}>
                    <a className={`list-row${isRoot ? ' subject-row' : ''}`} href={cardsHref(c.id)}>
                      {isRoot && <Monogram text={monos.get(c.label) ?? '?'} />}
                      <span className="row-main">
                        <span className="row-title">{c.label}</span>
                        <span className="row-sub">{summary(c)}</span>
                      </span>
                      <Mark name={isRoot ? subjectMark(i) : ROW_MARKS[i % ROW_MARKS.length]!} className="row-mark" />
                      <Icon name="chevron" className="chev" />
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {direct.length > 0 && (
            <section>
              <div className="section-head list-head">
                <h2 className="home-subtitle">{node.children.length > 0 ? 'Cartes rattachées directement' : 'Cartes'}</h2>
                <span className="muted small">Touchez une carte pour la modifier</span>
              </div>
              <ul className="list">
                {cards.map((c) => (
                  <CardRow key={c.cardId} card={c} />
                ))}
              </ul>
            </section>
          )}
          {isRoot && node.children.length === 0 && <p className="muted">Aucune carte pour l'instant : créez votre première carte ou importez un fichier CSV.</p>}
        </>
      )}
      {shown < ids.length && (
        <button type="button" className="btn secondary block" onClick={() => setShown((s) => s + PAGE)}>
          Afficher plus ({ids.length - shown} restantes)
        </button>
      )}
    </div>
  );
}
