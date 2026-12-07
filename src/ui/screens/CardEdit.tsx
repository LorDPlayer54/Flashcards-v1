// Lot 3B : ajout et modification manuelles d'une carte (formulaire adapté au téléphone).
// Tous les champs pédagogiques, questions ouvertes et QCM. v1.3 (lot B) : aucun choix de mémorisation ; l'effet d'une
// modification est décidé par l'application (repo.updateCard, imports/changeKind.ts), comme lors d'une réimportation.
import { useEffect, useMemo, useState } from 'react';
import type { Card, CardMeta } from '../../domain/types';
import { contentChanged, contentFromForm, formFromCard, mcqAnswerText, OPTION_IDS, type CardForm, type FormField } from '../../library/cardForm';
import { CardConflictError, createCard, getCard, MANUAL_COLLECTION_NAME, updateCard } from '../../storage/repo';
import { breadcrumb, ROOT_ID } from '../../taxonomy/tree';
import { useApp } from '../AppContext';
import { CARD_SAVED_KEY } from './CardManager';
import { ConfirmDialog, ErrorNotice, SavedNotice, errorMessage, Segmented, TopBar, originOf } from '../components/common';
import { clearNavigationGuard, goBackTo, href, libraryHref, previousHash, resumeNavigation, setNavigationGuard, type BlockedNavigation } from '../router';

const DIFFICULTIES = ['Facile', 'Moyen', 'Difficile'];

function unique(values: (string | undefined)[]): string[] {
  return [...new Set(values.filter((v): v is string => Boolean(v)))].sort((a, b) => a.localeCompare(b, 'fr'));
}

const NEW_LABEL = '\u0000nouveau';

function labelLists(metas: readonly CardMeta[], matiere: string, theme: string) {
  const inMat = metas.filter((m) => m.matiere === matiere);
  const inTheme = inMat.filter((m) => (m.theme ?? '') === theme);
  return {
    matieres: unique(metas.map((m) => m.matiere)),
    themes: unique(inMat.map((m) => m.theme)),
    lecons: unique(inTheme.map((m) => m.lecon)),
    notions: unique(inTheme.map((m) => m.notion)),
    types: unique(metas.map((m) => m.typePedagogique)),
  };
}

export function CardEdit({ cardId, nodeId }: { cardId?: string; nodeId?: string }) {
  const { db, metas, tax, collections, reload } = useApp();
  const editing = cardId !== undefined;
  const [card, setCard] = useState<Card | null | undefined>(editing ? undefined : null);
  const [form, setForm] = useState<CardForm | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [target, setTarget] = useState<string>('manual');
  const [errors, setErrors] = useState<Partial<Record<FormField, string>>>({});
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<{ message: string; conflict: boolean } | null>(null);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  /** Formulaire tel qu'affiché au chargement : sert à détecter les modifications non enregistrées */
  const [initial, setInitial] = useState<string | null>(null);
  /** Sortie en attente de confirmation : bouton Annuler/retour de l'écran, ou navigation interceptée (retour du navigateur, lien) */
  const [askLeave, setAskLeave] = useState<false | 'cancel' | BlockedNavigation>(false);

  // Chargement (modification) ou préremplissage d'après le niveau consulté (ajout)
  useEffect(() => {
    let alive = true;
    setLoadError(null);
    if (!editing) {
      const prefill: Record<string, string> = {};
      if (nodeId && nodeId !== ROOT_ID && tax.byId.has(nodeId)) for (const n of breadcrumb(tax, nodeId)) if (n.kind !== 'root') prefill[n.kind] = n.label;
      const f = formFromCard(undefined, prefill);
      setForm(f);
      setInitial(JSON.stringify(f));
      return;
    }
    getCard(db, cardId)
      .then((c) => {
        if (!alive) return;
        setCard(c ?? null);
        const f = c ? formFromCard(c) : null;
        setForm(f);
        setInitial(f ? JSON.stringify(f) : null);
      })
      .catch((e: unknown) => alive && setLoadError(errorMessage(e)));
    return () => {
      alive = false;
    };
    // tax : uniquement pour le préremplissage initial
  }, [db, cardId, editing, attempt]);

  // Libellés existants de chaque niveau (un nouveau libellé reste possible)
  const suggestions = useMemo(() => labelLists(metas, form?.matiere ?? '', form?.theme ?? ''), [metas, form?.matiere, form?.theme]);
  const [newLabel, setNewLabel] = useState<Partial<Record<'matiere' | 'theme' | 'lecon' | 'notion', boolean>>>({});

  const back = editing ? href(`card/${encodeURIComponent(cardId)}`) : nodeId ? libraryHref(nodeId) : libraryHref(ROOT_ID);
  /** Quitte l'édition sans écrire : retour naturel à la fiche (ou à la bibliothèque) qui a ouvert le formulaire, sans boucle */
  const leave = (dest: string = back) => {
    clearNavigationGuard();
    // 1.3.0 : ouvert depuis « Créer ou modifier des cartes », le formulaire y revient (même niveau, même recherche)
    if (previousHash()?.startsWith('#/cards')) {
      window.history.back();
      return;
    }
    // Retours du 7 décembre : une nouvelle carte ouverte depuis Plus (ou l'accueil) ramène à cet écran, pas à la bibliothèque
    goBackTo(dest, (prev) => prev === dest || prev.split('?')[0] === dest.split('?')[0] || (!editing && dest === back && originOf(prev) !== null && !prev.startsWith('#/card/')));
  };
  const dirty = form !== null && initial !== null && savedId === null && JSON.stringify(form) !== initial;
  const cancel = () => (dirty ? setAskLeave('cancel') : leave());

  // Formulaire modifié : retour du navigateur ou du téléphone, liens et barre de navigation demandent confirmation
  useEffect(() => {
    if (!dirty) return;
    return setNavigationGuard(window.location.hash, (b) => setAskLeave(b));
  }, [dirty]);

  if (loadError)
    return (
      <div className="page">
        <TopBar title="Modifier la carte" back={back} />
        <ErrorNotice message={`Impossible de charger la carte : ${loadError}`} onRetry={() => setAttempt((a) => a + 1)} />
      </div>
    );
  if (editing && card === undefined) return <div className="page center muted">Chargement…</div>;
  if (editing && card === null)
    return (
      <div className="page">
        <TopBar title="Modifier la carte" back={libraryHref(ROOT_ID)} />
        <p className="notice">Cette carte n'existe plus.</p>
      </div>
    );
  if (!form) return <div className="page center muted">Chargement…</div>;

  /** Un champ corrigé perd son message d'erreur (les autres restent jusqu'au prochain enregistrement) */
  const clearError = (...keys: FormField[]) =>
    setErrors((e) => {
      if (!keys.some((k) => e[k])) return e;
      const next = { ...e };
      for (const k of keys) delete next[k];
      return next;
    });
  const set = <K extends keyof CardForm>(key: K, value: CardForm[K]) => {
    setForm((f) => (f ? { ...f, [key]: value } : f));
    clearError(key, ...(key === 'formatQuestion' ? (['options', 'correctIndex', 'reponse'] as FormField[]) : []));
  };
  const setOption = (i: number, value: string) => {
    setForm((f) => (f ? { ...f, options: f.options.map((o, k) => (k === i ? value : o)) } : f));
    clearError('options');
  };

  /** Choix d'un libellé : un niveau supérieur modifié retire les niveaux inférieurs qui n'existent pas sous lui */
  const chooseLabel = (k: 'matiere' | 'theme' | 'lecon' | 'notion', v: string) => {
    if (v === NEW_LABEL) {
      setNewLabel((n) => ({ ...n, [k]: true }));
      set(k, '');
      return;
    }
    setNewLabel((n) => ({ ...n, [k]: false }));
    setForm((f) => {
      if (!f) return f;
      const next = { ...f, [k]: v };
      if (k === 'matiere' || k === 'theme') {
        const lists = labelLists(metas, next.matiere, next.theme);
        if (k === 'matiere' && !lists.themes.includes(next.theme)) next.theme = '';
        if (!lists.lecons.includes(next.lecon)) next.lecon = '';
        if (!lists.notions.includes(next.notion)) next.notion = '';
      }
      return next;
    });
    clearError(k);
  };

  const existing = card ?? undefined;
  const check = contentFromForm(form, existing);
  const unchanged = existing && check.ok && !contentChanged(existing, check.content);
  const manualCollection = collections.find((c) => c.manual);

  const save = async () => {
    const res = contentFromForm(form, existing);
    if (!res.ok) {
      setErrors(res.errors);
      return;
    }
    setErrors({});
    setBusy(true);
    setSaveError(null);
    let saved: Card;
    try {
      saved = existing
        ? await updateCard(db, {
            cardId: existing.cardId,
            expectedUpdatedAt: existing.updatedAt,
            content: res.content,
          })
        : await createCard(db, {
            content: res.content,
            collection: target === 'manual' ? { kind: 'manual' } : { kind: 'existing', collectionId: target },
          });
    } catch (e) {
      setBusy(false);
      setSaveError({
        message:
          e instanceof CardConflictError
            ? `Cette carte a été modifiée ailleurs. Vos modifications n'ont pas été enregistrées : rechargez la carte pour accéder à sa dernière version (les changements saisis ici seront perdus).`
            : `Enregistrement impossible. Aucune donnée n'a été modifiée (${errorMessage(e)}). Réessayez.`,
        conflict: e instanceof CardConflictError,
      });
      return;
    }
    setSavedId(saved.cardId); // enregistré : le formulaire n'est plus considéré comme modifié
    clearNavigationGuard();
    // 1.3.0 : confirmation affichée au retour sur « Créer ou modifier des cartes »
    if (previousHash()?.startsWith('#/cards')) {
      try {
        sessionStorage.setItem(CARD_SAVED_KEY, existing ? 'updated' : 'added');
      } catch {
        // stockage de l'onglet indisponible : retour sans confirmation
      }
    }
    try {
      await reload();
      leave(href(`card/${encodeURIComponent(saved.cardId)}`));
    } catch (e) {
      // La carte est enregistrée ; seule l'actualisation de la bibliothèque a échoué
      setBusy(false);
      setRefreshError(errorMessage(e));
    }
  };

  const retryRefresh = async () => {
    try {
      await reload();
      leave(href(`card/${encodeURIComponent(savedId!)}`));
    } catch (e) {
      setRefreshError(errorMessage(e));
    }
  };

  const err = (k: FormField) =>
    errors[k] ? (
      <p className="field-error" role="alert">
        {errors[k]}
      </p>
    ) : null;

  const textField = (k: 'matiere' | 'theme' | 'lecon' | 'notion' | 'typePedagogique', label: string, list?: string[], required = false) => (
    <div className="form-row">
      <label htmlFor={`f-${k}`}>
        {label}
        {required ? ' *' : ''}
      </label>
      <input
        id={`f-${k}`}
        className="input"
        value={form[k]}
        onChange={(e) => set(k, e.target.value)}
        list={list ? `l-${k}` : undefined}
        autoComplete="off"
        aria-invalid={Boolean(errors[k])}
      />
      {list && (
        <datalist id={`l-${k}`}>
          {list.map((v) => (
            <option key={v} value={v} />
          ))}
        </datalist>
      )}
      {err(k)}
    </div>
  );

  /** 1.3.0 : libellé existant (liste du niveau) ou nouveau libellé saisi */
  const labelField = (k: 'matiere' | 'theme' | 'lecon' | 'notion', label: string, empty: string, list: string[], required = false) => {
    const value = form[k];
    const typing = newLabel[k] || (value !== '' && !list.includes(value)) || (required && list.length === 0);
    return (
      <div className="form-row">
        <label htmlFor={`f-${k}`}>
          {label}
          {required ? ' *' : ''}
        </label>
        <select
          id={`f-${k}`}
          className="input"
          value={typing ? NEW_LABEL : value}
          aria-invalid={Boolean(errors[k])}
          onChange={(e) => chooseLabel(k, e.target.value)}
        >
          <option value="" disabled={required}>
            {empty}
          </option>
          {list.map((v) => (
            <option key={v} value={v}>
              {v}
            </option>
          ))}
          <option value={NEW_LABEL}>Nouveau libellé…</option>
        </select>
        {typing && (
          <input
            id={`f-${k}-new`}
            className="input label-new"
            value={value}
            placeholder={`Nom ${k === 'theme' ? 'du nouveau thème' : `de la nouvelle ${label.toLowerCase()}`}`}
            aria-label={`Nouveau libellé : ${label}`}
            autoComplete="off"
            onChange={(e) => set(k, e.target.value)}
          />
        )}
        {err(k)}
      </div>
    );
  };

  const area = (k: 'question' | 'reponse' | 'explication' | 'astucePiege', label: string, rows: number, required = false) => (
    <div className="form-row">
      <label htmlFor={`f-${k}`}>
        {label}
        {required ? ' *' : ''}
      </label>
      <textarea id={`f-${k}`} className="input textarea" rows={rows} value={form[k]} onChange={(e) => set(k, e.target.value)} aria-invalid={Boolean(errors[k])} />
      {err(k)}
    </div>
  );

  const correct = form.correctIndex !== null ? form.options[form.correctIndex]?.trim() : '';

  if (refreshError) {
    return (
      <div className="page">
        <TopBar title={editing ? 'Modifier la carte' : 'Ajouter une carte'} back={back} />
        <SavedNotice
          title="Carte enregistrée"
          message={`L'affichage de la bibliothèque n'a pas pu être actualisé (${refreshError}). La carte n'a pas besoin d'être enregistrée de nouveau.`}
          onRefresh={() => void retryRefresh()}
        >
          <button type="button" className="btn secondary block" onClick={() => leave(href(`card/${encodeURIComponent(savedId!)}`))}>
            Voir la carte
          </button>
        </SavedNotice>
      </div>
    );
  }

  return (
    <div className="page with-action-bar card-form">
      <TopBar title={editing ? 'Modifier la carte' : 'Ajouter une carte'} back={cancel} backLabel="Annuler" />

      <section className="card-block">
        <h3 className="label">Classement</h3>
        {labelField('matiere', 'Matière', 'Choisir une matière', suggestions.matieres, true)}
        {labelField('theme', 'Thème', 'Aucun thème', suggestions.themes)}
        {labelField('lecon', 'Leçon', 'Aucune leçon', suggestions.lecons)}
        {labelField('notion', 'Notion', 'Aucune notion', suggestions.notions)}
      </section>

      <section className="card-block">
        <h3 className="label">Caractéristiques</h3>
        {textField('typePedagogique', 'Type pédagogique', suggestions.types)}
        <div className="form-row">
          <label htmlFor="f-difficulte">Difficulté</label>
          <select id="f-difficulte" className="input" value={form.difficulte} onChange={(e) => set('difficulte', e.target.value)}>
            <option value="">Non renseignée</option>
            {[...new Set([...DIFFICULTIES, ...(form.difficulte && !DIFFICULTIES.includes(form.difficulte) ? [form.difficulte] : [])])].map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </div>
        {!editing && (
          <div className="form-row">
            <label htmlFor="f-collection">Collection</label>
            <select id="f-collection" className="input" value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="manual">{manualCollection ? manualCollection.name : `${MANUAL_COLLECTION_NAME} (nouvelle)`}</option>
              {collections
                .filter((c) => !c.manual)
                .map((c) => (
                  <option key={c.collectionId} value={c.collectionId}>
                    {c.name}
                  </option>
                ))}
            </select>
          </div>
        )}
      </section>

      <section className="card-block">
        <h3 className="label">Contenu</h3>
        <div className="form-row">
          <span className="form-label">Format</span>
          <Segmented
            label="Format de la question"
            value={form.formatQuestion}
            onChange={(v) => set('formatQuestion', v)}
            options={[
              { value: 'open', label: 'Question ouverte' },
              { value: 'mcq', label: 'QCM' },
            ]}
          />
        </div>
        {area('question', form.formatQuestion === 'mcq' ? 'Énoncé (sans les propositions)' : 'Question', 4, true)}
        {form.formatQuestion === 'mcq' ? (
          <fieldset className="form-row options-edit">
            <legend>Propositions * (2 à 5) et bonne réponse</legend>
            {OPTION_IDS.map((id, i) => (
              <div key={id} className="option-edit">
                <input
                  type="radio"
                  name="correct"
                  id={`f-correct-${id}`}
                  checked={form.correctIndex === i}
                  onChange={() => set('correctIndex', i)}
                  aria-label={`Bonne réponse : ${id}`}
                />
                <label htmlFor={`f-opt-${id}`} className="opt-letter">
                  {id}
                </label>
                <input id={`f-opt-${id}`} className="input" value={form.options[i] ?? ''} onChange={(e) => setOption(i, e.target.value)} />
              </div>
            ))}
            <p className="muted small">Cochez le rond de la bonne proposition. Les emplacements vides en fin de liste sont ignorés.</p>
            {err('options')}
            {err('correctIndex')}
            {correct && form.correctIndex !== null && (
              <p className="small">Réponse affichée : {mcqAnswerText({ id: OPTION_IDS[form.correctIndex]!, text: correct })}</p>
            )}
          </fieldset>
        ) : (
          area('reponse', 'Réponse', 4, true)
        )}
        {area('explication', 'Explication', 3)}
        {area('astucePiege', 'Astuce / Piège', 2)}
      </section>

      {saveError && (
        <ErrorNotice
          message={saveError.message}
          onRetry={saveError.conflict ? () => setAttempt((a) => a + 1) : () => void save()}
          retryLabel={saveError.conflict ? 'Recharger la carte' : 'Réessayer'}
          busy={busy}
        />
      )}
      {Object.keys(errors).length > 0 && (
        <p className="notice error" role="alert">
          Corrigez les champs signalés avant d'enregistrer.
        </p>
      )}

      <div className="action-bar edit-actions">
        <button type="button" className="btn secondary" onClick={cancel} disabled={busy}>
          Annuler
        </button>
        <button type="button" className="btn primary" onClick={() => void save()} disabled={busy || unchanged}>
          {busy ? 'Enregistrement…' : unchanged ? 'Aucune modification' : editing ? 'Enregistrer' : 'Ajouter la carte'}
        </button>
      </div>

      {askLeave && (
        <ConfirmDialog
          title="Abandonner les modifications ?"
          confirmLabel="Abandonner les modifications"
          cancelLabel="Continuer l'édition"
          danger
          onConfirm={() => {
            const pending = askLeave;
            setAskLeave(false);
            if (pending === 'cancel') leave();
            else if (pending) resumeNavigation(pending);
          }}
          onCancel={() => setAskLeave(false)}
        >
          <p>Les changements saisis ne seront pas enregistrés. La carte, son historique et sa mémorisation restent inchangés.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
