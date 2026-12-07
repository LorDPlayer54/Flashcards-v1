// État global : base ouverte, projection des cartes, arbre, collections.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { CardMeta, Collection, ScopeSpec, TestConfig } from '../domain/types';
import { dataReplacedPhase, subscribeDataReplaced } from '../backup/channel';
import { openFlashcardsDb, type DB } from '../storage/db';
import {
  ensureStudiedProgram,
  getDailyMinutes,
  getLabelRules,
  getSetting,
  getStudiedProgram,
  listCollections,
  loadAllMeta,
  saveStudiedProgram,
  setDailyMinutes as saveDailyMinutes,
  setSetting,
} from '../storage/repo';
import { normalizeUnits, studiedMetas } from '../program/studied';
import type { LabelRule } from '../taxonomy/labelMerge';
import { APPEARANCE_KEY, applyAppearance, cacheAppearance, DEFAULT_APPEARANCE, parseAppearance, type Appearance } from '../settings/preferences';
import { buildTaxonomy, type Taxonomy } from '../taxonomy/tree';

interface LibraryState {
  metas: CardMeta[];
  tax: Taxonomy;
  collections: Collection[];
  /** Lot 4 : fusions de libellés mémorisées (affichage des périmètres renommés depuis une séance) */
  labelRules: LabelRule[];
  /** v1.1.0 : unités du programme étudié (libellés actuels) et cartes correspondantes */
  studiedUnits: Set<string>;
  studied: CardMeta[];
  /** v1.3 : temps de révision par jour (minutes) ; null tant qu'il n'a pas été choisi (question posée au lancement) */
  dailyMinutes: number | null;
}

interface AppContextValue extends LibraryState {
  db: DB;
  /** Recharge la projection après un import, une suppression… */
  reload: () => Promise<void>;
  /** Périmètre transmis à l'écran de configuration (recherche, « Refaire les erreurs ») */
  pendingScope: ScopeSpec | null;
  setPendingScope: (s: ScopeSpec | null) => void;
  /** Lot 3A : réglages à reprendre pour « Refaire un test sur ce périmètre » */
  pendingConfig: TestConfig | null;
  setPendingConfig: (c: TestConfig | null) => void;
  /** Lot 3B : thème et taille du texte (appliqués immédiatement, enregistrés dans la base) */
  appearance: Appearance;
  setAppearance: (a: Appearance) => Promise<void>;
  /** v1.1.0 : enregistre le programme étudié (écrit d'abord, affichage ensuite) */
  setStudiedUnits: (units: ReadonlySet<string>) => Promise<void>;
  /** v1.3 : enregistre le temps de révision par jour (écrit d'abord, affichage ensuite) */
  setDailyMinutes: (n: number) => Promise<void>;
}

const Ctx = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('useApp doit être utilisé dans <AppProvider>');
  return v;
}

function withStudied(base: Omit<LibraryState, 'studiedUnits' | 'studied'>, units: Iterable<string>): LibraryState {
  const studiedUnits = normalizeUnits(units, base.labelRules);
  return { ...base, studiedUnits, studied: studiedMetas(base.metas, studiedUnits) };
}

async function loadLibrary(db: DB): Promise<LibraryState> {
  const [metas, collections, labelRules, dailyMinutes] = await Promise.all([
    loadAllMeta(db),
    listCollections(db),
    getLabelRules(db).catch(() => []),
    getDailyMinutes(db).catch(() => null),
  ]);
  // v1.1.0 : programme étudié (déduit une fois de l'historique pour une bibliothèque antérieure)
  const program = await ensureStudiedProgram(db).catch(() => getStudiedProgram(db).catch(() => null));
  return withStudied({ metas, tax: buildTaxonomy(metas), collections, labelRules, dailyMinutes }, program?.units ?? []);
}

/**
 * Retours d'essai du 7 décembre 2026 : la sélection d'un test à préparer (erreurs d'un bilan, résultats d'une
 * recherche, périmètre à refaire) est gardée pour l'onglet, afin de survivre à un rechargement de la page (iPhone qui
 * recharge un onglet resté en arrière-plan, par exemple). Écran d'affichage seulement : aucune donnée de l'utilisateur.
 */
const PENDING_SCOPE_KEY = 'flashcards-ena:pendingScope';
const PENDING_CONFIG_KEY = 'flashcards-ena:pendingConfig';
function readPending<T>(key: string): T | null {
  try {
    const v = sessionStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}
function writePending(key: string, value: unknown): void {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // stockage de l'onglet indisponible : la sélection reste en mémoire
  }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [db, setDb] = useState<DB | null>(null);
  const [lib, setLib] = useState<LibraryState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pendingScope, setPendingScopeState] = useState<ScopeSpec | null>(() => readPending<ScopeSpec>(PENDING_SCOPE_KEY));
  const [pendingConfig, setPendingConfigState] = useState<TestConfig | null>(() => readPending<TestConfig>(PENDING_CONFIG_KEY));
  const setPendingScope = useCallback((v: ScopeSpec | null) => {
    writePending(PENDING_SCOPE_KEY, v);
    setPendingScopeState(v);
  }, []);
  const setPendingConfig = useCallback((v: TestConfig | null) => {
    writePending(PENDING_CONFIG_KEY, v);
    setPendingConfigState(v);
  }, []);
  const [appearance, setAppearanceState] = useState<Appearance>(DEFAULT_APPEARANCE);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (!('indexedDB' in window)) throw new Error("Ce navigateur ne permet pas le stockage local (IndexedDB).");
        const opened = await openFlashcardsDb();
        // Préférences d'affichage : un échec de lecture garde l'affichage par défaut (thème du système)
        const pref = parseAppearance(await getSetting(opened, APPEARANCE_KEY, null).catch(() => null));
        if (!cancelled) {
          applyAppearance(pref);
          cacheAppearance(pref);
          setAppearanceState(pref);
        }
        const state = await loadLibrary(opened);
        // v0.4.1 : restauration dans un autre onglet → connexion fermée, plus aucune écriture possible ici.
        const closeIfReplaced = () => {
          if (dataReplacedPhase() !== null) opened.close();
        };
        subscribeDataReplaced(closeIfReplaced);
        closeIfReplaced();
        if (cancelled) opened.close();
        else {
          setDb(opened);
          setLib(state);
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const reload = useCallback(async () => {
    if (!db) return;
    setLib(await loadLibrary(db));
  }, [db]);

  const setAppearance = useCallback(
    async (a: Appearance) => {
      if (!db) return;
      await setSetting(db, APPEARANCE_KEY, a); // enregistré d'abord : l'affichage ne change que si le réglage est conservé
      applyAppearance(a);
      cacheAppearance(a);
      setAppearanceState(a);
    },
    [db],
  );

  const setStudiedUnits = useCallback(
    async (units: ReadonlySet<string>) => {
      if (!db) return;
      const saved = await saveStudiedProgram(db, units);
      setLib((cur) => (cur ? withStudied(cur, saved.units) : cur));
    },
    [db],
  );

  const setDailyMinutes = useCallback(
    async (n: number) => {
      if (!db) return;
      await saveDailyMinutes(db, n);
      setLib((cur) => (cur ? { ...cur, dailyMinutes: n } : cur));
    },
    [db],
  );

  const value = useMemo<AppContextValue | null>(
    () =>
      db && lib
        ? { db, ...lib, reload, pendingScope, setPendingScope, pendingConfig, setPendingConfig, appearance, setAppearance, setStudiedUnits, setDailyMinutes }
        : null,
    [db, lib, reload, pendingScope, setPendingScope, pendingConfig, setPendingConfig, appearance, setAppearance, setStudiedUnits, setDailyMinutes],
  );

  if (error) {
    return (
      <div className="page">
        <h1>Stockage indisponible</h1>
        <p className="notice error">{error}</p>
        <p>Essayez un autre navigateur (Chrome, Safari, Firefox) et évitez la navigation privée.</p>
      </div>
    );
  }
  if (!value) {
    return (
      <div className="page center">
        <p className="muted">Chargement de la bibliothèque…</p>
      </div>
    );
  }
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
