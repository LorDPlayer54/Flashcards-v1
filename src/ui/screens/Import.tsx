// Parcours d'import : fichiers → collection → correspondance des colonnes → aperçu → confirmation.
import { useMemo, useRef, useState } from 'react';
import type { CardDraft } from '../../imports/buildCards';
import {
  autoDetectMapping,
  TARGET_FIELDS,
  validateMapping,
  type ColumnMapping,
  type FixedValues,
  type TargetField,
} from '../../imports/columnMapping';
import { parseCsvBytes, type ParsedCsv } from '../../imports/csvParse';
import { baseName, planBatch, runBatch, type BatchEntry, type BatchResult, type BatchTarget } from '../../imports/batchImport';
import {
  analyseFile,
  analysisKey,
  defaultTarget,
  draftsForConfirm,
  ImportCommitError,
  LatestOnly,
  runImport,
  type AnalysisParams,
  type AnalysisResult,
} from '../../imports/importFlow';
import { commitImport, getCardsOfCollection, getLabelRules, type ImportOutcome } from '../../storage/repo';
import { useApp } from '../AppContext';
import { ErrorNotice, errorMessage, formatLabel, plural, num, TopBar, useBackTo, Disclosure } from '../components/common';
import { RichText } from '../components/RichText';
import { href } from '../router';
import { plainText } from '../../domain/text';

interface QueuedFile {
  name: string;
  parsed?: ParsedCsv;
  readError?: string;
  /** Collection choisie sur l'écran de l'import groupé, reprise dans le parcours fichier par fichier */
  target?: BatchTarget;
}

type Step = 'pick' | 'configure' | 'preview' | 'importing' | 'done' | 'batch' | 'batch-importing' | 'batch-done';

export function Import() {
  const nav = useBackTo(href('more', { p: 'import' }), 'Plus');
  const { db, collections, reload } = useApp();
  const [queue, setQueue] = useState<QueuedFile[]>([]);
  const [current, setCurrent] = useState(0);
  // Refonte (CSV-MAP-01) : « Correspondance des colonnes » repliée par défaut, état d'affichage uniquement
  const [mapOpen, setMapOpen] = useState(false);
  const mapToggle = useRef<HTMLButtonElement>(null);
  const [step, setStep] = useState<Step>('pick');

  // Configuration du fichier courant
  const [targetKind, setTargetKind] = useState<'new' | 'existing'>('new');
  const [newName, setNewName] = useState('');
  const [existingId, setExistingId] = useState('');
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [fixed, setFixed] = useState<FixedValues>({});

  // Résultats
  /** v1.1.1 : aperçu associé aux paramètres qui l'ont produit */
  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [analysing, setAnalysing] = useState(false);
  const gate = useRef(new LatestOnly());
  const [outcome, setOutcome] = useState<ImportOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [showAllIssues, setShowAllIssues] = useState(false);
  /** Choix explicite : importer les QCM non analysables comme questions ouvertes (désactivé par défaut) */
  const [ambiguousAsOpen, setAmbiguousAsOpen] = useState(false);

  // Retours d'essai du 7 décembre 2026 : plusieurs fichiers validés en une fois
  const [picked, setPicked] = useState<QueuedFile[]>([]);
  const [batch, setBatch] = useState<BatchEntry[] | null>(null);
  const [batchError, setBatchError] = useState<string | null>(null);
  /** 12 décembre 2026 : collection choisie pour un fichier de l'import groupé (sinon, la proposition) */
  const [batchTargets, setBatchTargets] = useState<Map<number, BatchTarget>>(new Map());
  const [reanalysing, setReanalysing] = useState(false);
  const batchSeq = useRef(0);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [progress, setProgress] = useState<{ done: number; total: number }>({ done: 0, total: 0 });
  const [batchResults, setBatchResults] = useState<BatchResult<ImportOutcome>[]>([]);
  /** Écran de l'import groupé auquel revient le parcours fichier par fichier */
  const [returnStep, setReturnStep] = useState<Step | null>(null);

  const file = queue[current];

  const prepareFile = (f: QueuedFile | undefined) => {
    gate.current.invalidate();
    setMapOpen(false);
    setAnalysis(null);
    setAnalysing(false);
    setOutcome(null);
    setError(null);
    setRefreshError(null);
    setAmbiguousAsOpen(false);
    setShowAllIssues(false);
    setFixed({});
    setTargetKind('new');
    setExistingId(collections[0]?.collectionId ?? '');
    if (!f) return;
    setNewName(baseName(f.name));
    setMapping(f.parsed ? autoDetectMapping(f.parsed.headers) : {});
    // Fichier déjà importé : la mise à jour de sa collection est proposée (aucune carte n'est jamais supprimée).
    // Collection choisie sur l'écran de l'import groupé : elle est reprise.
    const chosen = f.target && (f.target.targetKind === 'new' || collections.some((c) => c.collectionId === f.target!.existingId)) ? f.target : null;
    const t = chosen ?? defaultTarget(f.name, collections, baseName(f.name));
    if (t.targetKind === 'existing') {
      setTargetKind('existing');
      setExistingId(t.existingId);
    }
  };

  const analyseBatch = async (list: QueuedFile[], targets: ReadonlyMap<number, BatchTarget> = new Map()) => {
    const seq = ++batchSeq.current;
    setBatch(null);
    setBatchError(null);
    try {
      const rules = await getLabelRules(db).catch(() => []);
      const entries = await planBatch(list, collections, (id) => getCardsOfCollection(db, id), rules, targets);
      if (seq !== batchSeq.current) return;
      setBatch(entries);
      setSelected(new Set(entries.filter((e) => e.status === 'ready').map((e) => e.index)));
    } catch (e) {
      if (seq === batchSeq.current) setBatchError(`Analyse impossible : ${errorMessage(e)}`);
    }
  };

  /** Changement de collection d'un fichier : analyse refaite, l'écran et les cases décochées sont conservés */
  const changeTarget = async (index: number, target: BatchTarget) => {
    const targets = new Map(batchTargets).set(index, target);
    setBatchTargets(targets);
    const before = batch;
    const seq = ++batchSeq.current;
    setReanalysing(true);
    try {
      const rules = await getLabelRules(db).catch(() => []);
      const entries = await planBatch(picked, collections, (id) => getCardsOfCollection(db, id), rules, targets);
      if (seq !== batchSeq.current) return;
      const wasReady = new Set((before ?? []).filter((e) => e.status === 'ready').map((e) => e.index));
      setBatch(entries);
      setSelected(
        (s) => new Set(entries.filter((e) => e.status === 'ready' && (e.index === index || !wasReady.has(e.index) || s.has(e.index))).map((e) => e.index)),
      );
      setBatchError(null);
    } catch (e) {
      if (seq === batchSeq.current) setBatchError(`Analyse impossible : ${errorMessage(e)}`);
    } finally {
      if (seq === batchSeq.current) setReanalysing(false);
    }
  };

  /** Parcours détaillé, fichier par fichier, pour les fichiers indiqués */
  const startSequential = (indices: number[], from: Step) => {
    const list = indices.filter((i) => picked[i]).map((i) => ({ ...picked[i]!, target: batchTargets.get(i) }));
    if (list.length === 0) return;
    setQueue(list);
    setCurrent(0);
    prepareFile(list[0]);
    setReturnStep(from);
    setStep('configure');
  };

  const confirmBatch = async () => {
    if (!batch) return;
    const chosen = batch.filter((e) => e.status === 'ready' && selected.has(e.index) && e.analysis);
    if (chosen.length === 0) return;
    setStep('batch-importing');
    setProgress({ done: 0, total: chosen.length });
    const results = await runBatch(
      chosen,
      (e) => {
        const p = e.analysis!.params;
        const target = p.targetKind === 'new' ? { kind: 'new' as const, name: p.newName } : { kind: 'existing' as const, collectionId: p.existingId };
        // Chaque fichier dans sa propre transaction ; la comparaison définitive est refaite à l'intérieur
        return commitImport(db, target, e.name, e.analysis!.build.drafts, new Date().toISOString());
      },
      (done, total) => setProgress({ done, total }),
    );
    setBatchResults(results);
    try {
      await reload();
      setRefreshError(null);
    } catch (e) {
      setRefreshError(errorMessage(e));
    }
    if (results.some((r) => r.outcome)) void navigator.storage?.persist?.().catch(() => undefined);
    setStep('batch-done');
  };

  const onPick = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const list: QueuedFile[] = [];
    for (const f of Array.from(files)) {
      try {
        const bytes = new Uint8Array(await f.arrayBuffer());
        list.push({ name: f.name, parsed: parseCsvBytes(bytes) });
      } catch (e) {
        list.push({ name: f.name, readError: e instanceof Error ? e.message : String(e) });
      }
    }
    setPicked(list);
    setBatchTargets(new Map());
    setReturnStep(null);
    if (list.length > 1) {
      setQueue([]);
      setStep('batch');
      void analyseBatch(list);
      return;
    }
    setQueue(list);
    setCurrent(0);
    prepareFile(list[0]);
    setStep('configure');
  };

  const problems = useMemo(() => validateMapping(mapping, fixed), [mapping, fixed]);

  const currentParams: AnalysisParams = { mapping, fixed, targetKind, newName, existingId, ambiguousAsOpen };
  const currentKey = analysisKey(currentParams);
  /** Aperçu importable : seulement s'il correspond exactement aux paramètres affichés et qu'aucune analyse n'est en cours */
  const ready = draftsForConfirm(analysis, currentKey, analysing);

  const analyse = async (params: AnalysisParams) => {
    if (!file?.parsed || validateMapping(params.mapping, params.fixed).length > 0) return;
    const token = gate.current.begin(); // toute analyse plus ancienne devient caduque
    setError(null);
    setAnalysis(null); // l'ancien aperçu est invalidé immédiatement
    setAnalysing(true);
    setShowAllIssues(false);
    setStep('preview');
    try {
      // Lot 3B : fusions de libellés mémorisées (en cas d'échec de lecture, la transaction d'import les appliquera)
      const rules = await getLabelRules(db).catch(() => []);
      const res = await analyseFile(file.parsed, params, (id) => getCardsOfCollection(db, id), rules);
      if (!gate.current.isCurrent(token)) return; // résultat arrivé après une demande plus récente : ignoré
      setAnalysis(res);
    } catch (e) {
      if (gate.current.isCurrent(token)) setError(`Analyse impossible : ${errorMessage(e)}`);
    } finally {
      if (gate.current.isCurrent(token)) setAnalysing(false);
    }
  };

  const toggleAmbiguous = (value: boolean) => {
    setAmbiguousAsOpen(value);
    void analyse({ ...currentParams, ambiguousAsOpen: value });
  };

  const refresh = async () => {
    setRefreshing(true);
    try {
      await reload();
      setRefreshError(null);
    } catch (e) {
      setRefreshError(errorMessage(e));
    } finally {
      setRefreshing(false);
    }
  };

  const confirm = async () => {
    // Relu au moment du clic : jamais les brouillons d'une analyse caduque
    const valid = draftsForConfirm(analysis, analysisKey(currentParams), analysing);
    if (!file || !valid) return;
    gate.current.invalidate();
    setStep('importing');
    setError(null);
    const p = valid.params; // cible et brouillons issus de la même analyse
    const target = p.targetKind === 'new' ? { kind: 'new' as const, name: p.newName } : { kind: 'existing' as const, collectionId: p.existingId };
    try {
      // I1 : la transaction et le rafraîchissement de l'écran sont deux étapes distinctes
      // v1.3 (lot B) : l'effet de chaque modification sur la mémorisation est décidé par l'application
      const res = await runImport(() => commitImport(db, target, file.name, valid.build.drafts, new Date().toISOString()), reload);
      setOutcome(res.outcome);
      setRefreshError(res.refreshError ?? null);
      setStep('done');
      // Demande au navigateur de ne pas effacer les données en cas de manque d'espace (si supporté)
      void navigator.storage?.persist?.().catch(() => undefined);
    } catch (e) {
      const msg = e instanceof ImportCommitError ? e.message : errorMessage(e);
      setError(`Import annulé, aucune donnée modifiée : ${msg}`);
      setStep('preview');
    }
  };

  const nextFile = () => {
    const n = current + 1;
    setCurrent(n);
    prepareFile(queue[n]);
    setStep(n < queue.length ? 'configure' : 'pick');
    if (n >= queue.length) setQueue([]);
  };

  const reset = () => {
    setQueue([]);
    setCurrent(0);
    setPicked([]);
    setBatch(null);
    setBatchTargets(new Map());
    setBatchResults([]);
    setReturnStep(null);
    setStep('pick');
  };

  // ---------- Plusieurs fichiers : validation en une fois ----------
  if (step === 'batch' || step === 'batch-importing' || step === 'batch-done') {
    return (
      <BatchScreen
        step={step}
        batch={batch}
        batchError={batchError}
        selected={selected}
        progress={progress}
        results={batchResults}
        refreshError={refreshError}
        refreshing={refreshing}
        onRetryAnalysis={() => void analyseBatch(picked, batchTargets)}
        collections={collections}
        reanalysing={reanalysing}
        onTarget={(i, t) => void changeTarget(i, t)}
        onToggle={(i, on) =>
          setSelected((s) => {
            const next = new Set(s);
            if (on) next.add(i);
            else next.delete(i);
            return next;
          })
        }
        onConfirm={() => void confirmBatch()}
        onSequential={(indices, from) => startSequential(indices, from)}
        onRefresh={() => void refresh()}
        onReset={reset}
      />
    );
  }

  // ---------- Étape 1 : choix des fichiers ----------
  if (step === 'pick' || !file) {
    return (
      <div className="page">
        <TopBar title="Importer" back={nav.back} backLabel={nav.backLabel} />
        <section className="card-block">
          <p>Choisissez un ou plusieurs fichiers CSV. Les cartes et collections existantes ne sont jamais effacées.</p>
          <label className="btn primary block file-btn">
            Choisir des fichiers CSV
            <input
              type="file"
              accept=".csv,text/csv,text/plain,application/vnd.ms-excel"
              multiple
              onChange={(e) => {
                void onPick(e.target.files);
                e.target.value = '';
              }}
            />
          </label>
          <p className="muted small">
            Colonnes reconnues automatiquement : ID, Matière, Thème (ou Sous-catégorie), Leçon, Notion, Type, Difficulté, Question, Réponse,
            Explication, Astuce / Piège. Séparateur « , » ou « ; », UTF-8 avec ou sans BOM.
          </p>
        </section>
      </div>
    );
  }

  const header = (
    <TopBar
      title={`Importer ${queue.length > 1 ? `(${current + 1}/${queue.length})` : ''}`}
      back={
        step === 'preview'
          ? () => {
              gate.current.invalidate();
              setAnalysing(false);
              setStep('configure');
            }
          : step === 'configure'
            ? returnStep && current === 0
              ? () => {
                  // Retour à l'import groupé tant qu'aucun fichier n'a été traité dans ce parcours
                  setQueue([]);
                  setStep(returnStep);
                }
              : reset
            : undefined
      }
    />
  );

  if (file.readError || !file.parsed || file.parsed.fatal) {
    return (
      <div className="page">
        {header}
        <p className="notice error" role="alert">
          {file.parsed?.fatal
            ? `Fichier « ${file.name} » refusé : ${file.parsed.fatal} Aucune donnée n'a été importée ; corrigez le fichier puis réessayez.`
            : `Lecture impossible de « ${file.name} » : ${file.readError}`}
        </p>
        <button type="button" className="btn primary block" onClick={nextFile}>
          {current + 1 < queue.length ? 'Fichier suivant' : 'Terminer'}
        </button>
      </div>
    );
  }
  const parsed = file.parsed;

  // ---------- Étape 2 : collection + correspondance ----------
  if (step === 'configure') {
    const sample = parsed.rows[0] ?? [];
    const fieldSelect = (field: TargetField, label: string, required?: boolean) => (
      <label key={field} className="map-row">
        <span className="map-label">
          {label}
          {required && <span className="req"> *</span>}
        </span>
        <select
          className="input"
          value={mapping[field] ?? ''}
          onChange={(e) => setMapping((m) => ({ ...m, [field]: e.target.value === '' ? undefined : Number(e.target.value) }))}
        >
          <option value="">— aucune colonne —</option>
          {parsed.headers.map((h, i) => (
            <option key={i} value={i}>
              {h || `Colonne ${i + 1}`}
              {sample[i] ? ` (ex. ${plainText(sample[i]!).slice(0, 25).replace(/\s+/g, ' ')})` : ''}
            </option>
          ))}
        </select>
      </label>
    );

    return (
      <div className="page with-action-bar">
        {header}
        <section className="card-block">
          <p className="strong break">{file.name}</p>
          <p className="muted small">
            {plural(parsed.rows.length, 'ligne de données', 'lignes de données')} · séparateur « {parsed.delimiter === '\t' ? 'tabulation' : parsed.delimiter} » ·{' '}
            {parsed.encoding === 'utf-8' ? `UTF-8${parsed.hadBom ? ' (BOM)' : ''}` : 'Windows-1252'}
          </p>
          {parsed.warnings.map((w, i) => (
            <p key={i} className="notice small">
              {w}
            </p>
          ))}
        </section>

        <section className="field">
          <h3 className="label">Collection</h3>
          <label className="radio-row">
            <input type="radio" name="target" checked={targetKind === 'new'} onChange={() => setTargetKind('new')} />
            <span>Nouvelle collection</span>
          </label>
          {targetKind === 'new' && (
            <input className="input" value={newName} onChange={(e) => setNewName(e.target.value)} aria-label="Nom de la nouvelle collection" />
          )}
          <label className="radio-row">
            <input
              type="radio"
              name="target"
              checked={targetKind === 'existing'}
              disabled={collections.length === 0}
              onChange={() => setTargetKind('existing')}
            />
            <span>Mettre à jour une collection existante{collections.length === 0 ? ' (aucune)' : ''}</span>
          </label>
          {targetKind === 'existing' && (
            <select className="input" value={existingId} onChange={(e) => setExistingId(e.target.value)} aria-label="Collection à mettre à jour">
              {collections.map((c) => (
                <option key={c.collectionId} value={c.collectionId}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
        </section>

        {/* CSV-MAP-01 : détail replié par défaut ; les champs restent montés (valeurs conservées), masqués par `hidden` */}
        <section className="disclosure">
          <button
            ref={mapToggle}
            type="button"
            className="disclosure-head"
            aria-expanded={mapOpen}
            aria-controls="column-mapping"
            onClick={() => setMapOpen((o) => !o)}
          >
            <span>
              <span className="disclosure-title">Correspondance des colonnes</span>
              <span className="disclosure-sub">
                {plural(parsed.headers.length, 'colonne détectée', 'colonnes détectées')} ·{' '}
                {plural(Object.values(mapping).filter((v) => v !== undefined).length, 'champ associé', 'champs associés')}
              </span>
            </span>
            <Disclosure open={mapOpen} />
          </button>
          <div id="column-mapping" className="disclosure-body" hidden={!mapOpen}>
            {TARGET_FIELDS.filter((f) => !f.advanced).map((f) => fieldSelect(f.field, f.label, f.required))}
            <details className="advanced">
              <summary>Options de QCM dans des colonnes séparées</summary>
              {TARGET_FIELDS.filter((f) => f.advanced).map((f) => fieldSelect(f.field, f.label))}
            </details>
            <h3 className="label">Valeurs pour tout le fichier (facultatif)</h3>
            <p className="muted small">Utilisées seulement quand la colonne est absente ou vide. Rien n'est déduit du texte des questions.</p>
            {(['matiere', 'theme', 'lecon'] as const).map((k) => (
              <label key={k} className="map-row">
                <span className="map-label">{k === 'matiere' ? 'Matière' : k === 'theme' ? 'Thème' : 'Leçon'}</span>
                <input className="input" value={fixed[k] ?? ''} onChange={(e) => setFixed((f) => ({ ...f, [k]: e.target.value }))} />
              </label>
            ))}
          </div>
        </section>

        {problems.length > 0 && (
          <section className="notice error" role="alert">
            {problems.map((p, i) => (
              <p key={i}>{p.message}</p>
            ))}
            {!mapOpen && (
              <button
                type="button"
                className="btn secondary small"
                onClick={() => {
                  setMapOpen(true);
                  mapToggle.current?.focus();
                }}
              >
                Vérifier les colonnes
              </button>
            )}
          </section>
        )}
        {error && <p className="notice error">{error}</p>}

        <div className="action-bar">
          <button
            type="button"
            className="btn primary block"
            disabled={problems.length > 0 || (targetKind === 'existing' && !existingId)}
            onClick={() => void analyse(currentParams)}
          >
            Analyser le fichier
          </button>
        </div>
      </div>
    );
  }

  // ---------- Étape 3 : aperçu ----------
  if (step === 'preview' && (!analysis || analysing)) {
    return (
      <div className="page">
        {header}
        {error ? (
          <ErrorNotice message={error} onRetry={() => void analyse(currentParams)} />
        ) : (
          <p className="muted center" aria-live="polite">
            Analyse en cours…
          </p>
        )}
      </div>
    );
  }

  if (step === 'preview' && analysis) {
    const { build, plan, issues } = analysis;
    const malformed = issues.filter((i) => i.kind === 'malformed');
    const ambiguous = issues.filter((i) => i.kind === 'ambiguous-mcq');
    const otherErrors = issues.filter((i) => i.severity === 'error' && i.kind !== 'malformed' && i.kind !== 'ambiguous-mcq');
    const warnings = issues.filter((i) => i.severity === 'warning');
    const shownIssues = showAllIssues ? issues : issues.slice(0, 20);
    const byMatiere = new Map<string, number>();
    for (const d of build.drafts) byMatiere.set(d.matiere, (byMatiere.get(d.matiere) ?? 0) + 1);
    const nMcq = build.drafts.filter((d) => d.formatQuestion === 'mcq').length;
    const nothing = plan.toAdd.length === 0 && plan.toUpdate.length === 0;
    const samples: CardDraft[] = [
      ...build.drafts.filter((d) => d.formatQuestion === 'mcq').slice(0, 1),
      ...build.drafts.filter((d) => d.formatQuestion === 'open').slice(0, 2),
    ];

    return (
      <div className="page with-action-bar">
        {header}
        {/* Lot D : l'effet sur la bibliothèque d'abord, en résumé ; le détail de l'analyse ensuite */}
        <section className="card-block">
          <h3 className="label">Effet sur la bibliothèque</h3>
          <div className={`effect-grid${targetKind === 'existing' ? ' four' : ''}`}>
            <p className="effect-tile">
              <strong>{num(plan.toAdd.length)}</strong>
              <span>{plan.toAdd.length > 1 ? 'nouvelles cartes' : 'nouvelle carte'}</span>
            </p>
            {targetKind === 'existing' && (
              <>
                <p className="effect-tile">
                  <strong>{num(plan.toUpdate.length)}</strong>
                  <span>{plan.toUpdate.length > 1 ? 'cartes modifiées' : 'carte modifiée'}</span>
                </p>
                <p className="effect-tile">
                  <strong>{num(plan.unchanged)}</strong>
                  <span>{plan.unchanged > 1 ? 'inchangées' : 'inchangée'}</span>
                </p>
                <p className="effect-tile">
                  <strong>{num(plan.keptAbsent)}</strong>
                  <span>absentes du fichier, conservées</span>
                </p>
              </>
            )}
          </div>
          {targetKind === 'existing' && (plan.addedWithoutId > 0 || plan.unmatchedExistingWithoutId > 0) && (
            <p className="notice">
              {plan.addedWithoutId} carte(s) sans identifiant n'ont pas de copie strictement identique dans la collection : elles seront
              ajoutées comme nouvelles. Une carte sans identifiant ne peut pas être reconnue de façon fiable après modification ; si ce sont
              des versions corrigées de cartes existantes, cela créera des doublons. {plan.unmatchedExistingWithoutId} carte(s) existante(s)
              sans identifiant restent inchangées.
            </p>
          )}
          {analysis.remapped > 0 && (
            <p className="notice small">
              {plural(analysis.remapped, 'carte du fichier est reclassée', 'cartes du fichier sont reclassées')} selon vos fusions de libellés (Plus ›
              Libellés).
            </p>
          )}
          {plan.toUpdate.some((u) => u.existing.editedAt) && (
            <p className="notice small">
              {plural(plan.toUpdate.filter((u) => u.existing.editedAt).length, 'carte modifiée', 'cartes modifiées')} dans l'application{' '}
              {plan.toUpdate.filter((u) => u.existing.editedAt).length > 1 ? 'seront remplacées' : 'sera remplacée'} par la version du fichier.
            </p>
          )}
        </section>

        <section className="card-block">
          <h3 className="label">Détail de l'analyse</h3>
          <ul className="kv">
            <li>
              <span>Cartes valides</span>
              <strong>{build.drafts.length}</strong>
            </li>
            <li>
              <span>QCM / questions ouvertes</span>
              <strong>
                {nMcq} / {build.drafts.length - nMcq}
              </strong>
            </li>
            {[...byMatiere].map(([m, n]) => (
              <li key={m}>
                <span>Matière « {m} »</span>
                <strong>{n}</strong>
              </li>
            ))}
            {malformed.length > 0 && (
              <li>
                <span>Lignes CSV mal formées (exclues)</span>
                <strong>{malformed.length}</strong>
              </li>
            )}
            {ambiguous.length > 0 && (
              <li>
                <span>QCM non analysables {ambiguousAsOpen ? '(importés en questions ouvertes)' : '(exclus)'}</span>
                <strong>{ambiguous.length}</strong>
              </li>
            )}
            {otherErrors.length > 0 && (
              <li>
                <span>Autres lignes ignorées</span>
                <strong>{otherErrors.length}</strong>
              </li>
            )}
            {warnings.length > 0 && (
              <li>
                <span>Avertissements</span>
                <strong>{warnings.length}</strong>
              </li>
            )}
          </ul>
        </section>


        {build.fileWarnings.map((w, i) => (
          <p key={i} className="notice small">
            {w}
          </p>
        ))}

        {ambiguous.length > 0 && (
          <section className="card-block">
            <p className="small">
              {plural(ambiguous.length, 'carte ressemble', 'cartes ressemblent')} à un QCM mais ne peu{ambiguous.length > 1 ? 'vent' : 't'} pas être
              corrigée{ambiguous.length > 1 ? 's' : ''} de façon fiable. Par défaut elles sont exclues : corrigez-les dans le fichier puis
              réimportez-le dans la même collection.
            </p>
            <label className="radio-row">
              <input type="checkbox" checked={ambiguousAsOpen} onChange={(e) => toggleAmbiguous(e.target.checked)} />
              <span>Les importer quand même comme questions ouvertes (sans correction automatique)</span>
            </label>
          </section>
        )}

        {issues.length > 0 && (
          <section>
            <h3 className="section-title">Anomalies</h3>
            <ul className="issues">
              {shownIssues.map((i, k) => (
                <li key={k} className={i.severity}>
                  <strong>
                    Carte {i.row}
                    {i.externalId ? ` (${i.externalId})` : ''}
                  </strong>{' '}
                  — {i.message}
                </li>
              ))}
            </ul>
            {!showAllIssues && issues.length > shownIssues.length && (
              <button type="button" className="btn secondary block" onClick={() => setShowAllIssues(true)}>
                Afficher les {issues.length} anomalies
              </button>
            )}
          </section>
        )}

        {samples.length > 0 && (
          <section>
            <h3 className="section-title">Aperçu</h3>
            {samples.map((d, i) => (
              <article key={i} className="card-block small">
                <p className="crumbs small">
                  {[d.matiere, d.theme, d.lecon, d.notion].filter(Boolean).join(' › ')} · {formatLabel(d.formatQuestion)}
                </p>
                <RichText text={d.question} />
                {d.options && (
                  <ol className="options readonly">
                    {d.options.map((o) => (
                      <li key={o.id} className={o.id === d.correctOptionId ? 'option correct' : 'option'}>
                        <span className="opt-letter">{o.id}</span>
                        <RichText text={o.text} />
                      </li>
                    ))}
                  </ol>
                )}
                <p className="muted small">Réponse : {plainText(d.reponse)}</p>
              </article>
            ))}
          </section>
        )}

        {error && <p className="notice error">{error}</p>}

        <div className="action-bar">
          {nothing ? (
            <button type="button" className="btn secondary block" onClick={nextFile}>
              Rien à importer — {current + 1 < queue.length ? 'fichier suivant' : 'terminer'}
            </button>
          ) : (
            <button type="button" className="btn primary block" disabled={!ready} onClick={() => void confirm()}>
              Confirmer l'import ({plural(plan.toAdd.length + plan.toUpdate.length, 'carte', 'cartes')})
            </button>
          )}
        </div>
      </div>
    );
  }

  if (step === 'importing') {
    return (
      <div className="page center">
        <p className="strong">Import en cours…</p>
        <p className="muted">Ne fermez pas la page.</p>
      </div>
    );
  }

  // ---------- Étape 4 : terminé ----------
  return (
    <div className="page">
      {header}
      <section className="card-block">
        <h3 className="label">Importation réussie</h3>
        <p className="small">Les cartes sont enregistrées sur cet appareil.</p>
        {outcome && (
          <ul className="kv">
            <li>
              <span>Ajoutées</span>
              <strong>{outcome.added}</strong>
            </li>
            <li>
              <span>Mises à jour</span>
              <strong>{outcome.updated}</strong>
            </li>
            <li>
              <span>Inchangées</span>
              <strong>{outcome.unchanged}</strong>
            </li>
            {outcome.keptAbsent > 0 && (
              <li>
                <span>Conservées (absentes du fichier)</span>
                <strong>{outcome.keptAbsent}</strong>
              </li>
            )}
          </ul>
        )}
      </section>
      {refreshError && (
        <ErrorNotice
          message={`L'importation est bien enregistrée, mais l'affichage de la bibliothèque n'a pas pu être actualisé (${refreshError}). Inutile de réimporter le fichier.`}
          onRetry={() => void refresh()}
          retryLabel="Actualiser la bibliothèque"
          busy={refreshing}
        />
      )}
      <div className="button-stack">
        {current + 1 < queue.length ? (
          <button type="button" className="btn primary block" onClick={nextFile}>
            Fichier suivant ({queue[current + 1]!.name})
          </button>
        ) : (
          <a className="btn primary block" href={href('library')}>
            Voir la bibliothèque
          </a>
        )}
        <button type="button" className="btn secondary block" onClick={reset}>
          Importer d'autres fichiers
        </button>
      </div>
    </div>
  );
}

// ---------- Import groupé (retours d'essai du 7 décembre 2026) ----------

const STATUS_LABEL: Record<BatchEntry['status'], string> = { ready: 'Prêt', nothing: 'Rien à importer', check: 'À vérifier' };

function effectLine(e: BatchEntry): string | null {
  const plan = e.analysis?.plan;
  if (!plan) return null;
  if (!e.existing) return plural(plan.toAdd.length, 'nouvelle carte', 'nouvelles cartes');
  return [
    plural(plan.toAdd.length, 'nouvelle carte', 'nouvelles cartes'),
    plural(plan.toUpdate.length, 'modifiée', 'modifiées'),
    plural(plan.unchanged, 'inchangée', 'inchangées'),
  ].join(' · ');
}

function BatchScreen(props: {
  step: 'batch' | 'batch-importing' | 'batch-done';
  batch: BatchEntry[] | null;
  batchError: string | null;
  selected: Set<number>;
  progress: { done: number; total: number };
  results: BatchResult<ImportOutcome>[];
  refreshError: string | null;
  refreshing: boolean;
  onRetryAnalysis: () => void;
  collections: readonly { collectionId: string; name: string }[];
  reanalysing: boolean;
  onTarget: (index: number, target: BatchTarget) => void;
  onToggle: (index: number, on: boolean) => void;
  onConfirm: () => void;
  onSequential: (indices: number[], from: Step) => void;
  onRefresh: () => void;
  onReset: () => void;
}) {
  const { step, batch, selected } = props;
  const header = <TopBar title="Importer plusieurs fichiers" back={step === 'batch-importing' ? undefined : props.onReset} backLabel="Importer" />;

  if (step === 'batch-importing') {
    return (
      <div className="page center">
        <p className="strong" aria-live="polite">
          Import en cours… fichier {Math.min(props.progress.done + 1, props.progress.total)} sur {props.progress.total}
        </p>
        <p className="muted">Ne fermez pas la page.</p>
      </div>
    );
  }

  if (!batch) {
    return (
      <div className="page">
        {header}
        {props.batchError ? (
          <ErrorNotice message={props.batchError} onRetry={props.onRetryAnalysis} />
        ) : (
          <p className="muted center" aria-live="polite">
            Analyse des fichiers…
          </p>
        )}
      </div>
    );
  }

  if (step === 'batch-done') {
    const done = props.results.filter((r) => r.outcome);
    const failed = props.results.filter((r) => r.error);
    const imported = new Set(done.map((r) => r.index));
    const remaining = batch.filter((e) => e.status !== 'nothing' && !imported.has(e.index));
    const added = done.reduce((n, r) => n + r.outcome!.added, 0);
    const updated = done.reduce((n, r) => n + r.outcome!.updated, 0);
    return (
      <div className="page">
        {header}
        <section className="card-block">
          <h3 className="label">{failed.length === 0 ? 'Importation réussie' : 'Importation terminée'}</h3>
          <div className="effect-grid four">
            <p className="effect-tile">
              <strong>{num(added)}</strong>
              <span>{added > 1 ? 'cartes ajoutées' : 'carte ajoutée'}</span>
            </p>
            <p className="effect-tile">
              <strong>{num(updated)}</strong>
              <span>{updated > 1 ? 'cartes mises à jour' : 'carte mise à jour'}</span>
            </p>
          </div>
          <p className="small">
            {plural(done.length, 'fichier importé', 'fichiers importés')}. Les cartes sont enregistrées sur cet appareil.
          </p>
        </section>
        <ul className="batch-list" aria-label="Résultat par fichier">
          {props.results.map((r) => (
            <li key={r.index} className={`batch-file ${r.error ? 'failed' : 'ready'}`}>
              <div className="batch-head">
                <span className="batch-name">{r.name}</span>
                <span className={`batch-tag ${r.error ? 'check' : 'ready'}`}>{r.error ? 'Non importé' : 'Importé'}</span>
              </div>
              {r.outcome ? (
                <p className="small muted">
                  {plural(r.outcome.added, 'ajoutée', 'ajoutées')} · {plural(r.outcome.updated, 'mise à jour', 'mises à jour')} ·{' '}
                  {plural(r.outcome.unchanged, 'inchangée', 'inchangées')}
                  {r.outcome.keptAbsent > 0 ? ` · ${plural(r.outcome.keptAbsent, 'conservée', 'conservées')} (absente${r.outcome.keptAbsent > 1 ? 's' : ''} du fichier)` : ''}
                </p>
              ) : (
                <p className="small batch-error">Import annulé pour ce fichier, aucune donnée modifiée : {r.error}</p>
              )}
            </li>
          ))}
        </ul>
        {remaining.length > 0 && (
          <p className="small muted">
            Pas encore importé{remaining.length > 1 ? 's' : ''} : {remaining.map((e) => `« ${e.name} »`).join(', ')}.
          </p>
        )}
        {props.refreshError && (
          <ErrorNotice
            message={`L'importation est bien enregistrée, mais l'affichage de la bibliothèque n'a pas pu être actualisé (${props.refreshError}). Inutile de réimporter les fichiers.`}
            onRetry={props.onRefresh}
            retryLabel="Actualiser la bibliothèque"
            busy={props.refreshing}
          />
        )}
        <div className="button-stack">
          {remaining.length > 0 && (
            <button type="button" className="btn primary block" onClick={() => props.onSequential(remaining.map((e) => e.index), 'batch-done')}>
              Vérifier {remaining.length > 1 ? `les ${remaining.length} fichiers restants` : 'le fichier restant'}
            </button>
          )}
          <a className={`btn ${remaining.length > 0 ? 'secondary' : 'primary'} block`} href={href('library')}>
            Voir la bibliothèque
          </a>
          <button type="button" className="btn secondary block" onClick={props.onReset}>
            Importer d'autres fichiers
          </button>
        </div>
      </div>
    );
  }

  const chosen = batch.filter((e) => e.status === 'ready' && selected.has(e.index));
  const cards = chosen.reduce((n, e) => n + e.toWrite, 0);
  const toCheck = batch.filter((e) => e.status === 'check').length;
  const all = batch.map((e) => e.index);
  return (
    <div className="page with-action-bar">
      {header}
      <section className="card-block">
        <p className="small">
          {plural(batch.length, 'fichier analysé', 'fichiers analysés')}. Pour chaque fichier, choisissez une nouvelle collection ou la mise à jour
          d'une collection existante. Aucune carte n'est supprimée.
        </p>
        {batch.some((e) => e.status === 'ready') ? (
          <div className="effect-grid four">
            <p className="effect-tile">
              <strong>{num(chosen.length)}</strong>
              <span>{chosen.length > 1 ? 'fichiers sélectionnés' : 'fichier sélectionné'}</span>
            </p>
            <p className="effect-tile">
              <strong>{num(cards)}</strong>
              <span>{cards > 1 ? 'cartes à enregistrer' : 'carte à enregistrer'}</span>
            </p>
          </div>
        ) : toCheck === 0 ? (
          <p className="small strong">Rien à importer : les cartes de ces fichiers sont déjà à jour.</p>
        ) : null}
        {toCheck > 0 && (
          <p className="small">
            {plural(toCheck, 'fichier demande', 'fichiers demandent')} un choix de votre part : {toCheck > 1 ? 'ils seront proposés' : 'il sera proposé'} après
            l'import, un par un.
          </p>
        )}
      </section>

      <ul className="batch-list" aria-label="Fichiers sélectionnés">
        {batch.map((e) => {
          const line = effectLine(e);
          const nameId = `batch-name-${e.index}`;
          return (
            <li key={e.index} className={`batch-file ${e.status}`}>
              <div className="batch-head">
                {e.status === 'ready' ? (
                  <input
                    type="checkbox"
                    className="batch-check"
                    checked={selected.has(e.index)}
                    aria-labelledby={nameId}
                    onChange={(ev) => props.onToggle(e.index, ev.target.checked)}
                  />
                ) : null}
                <span id={nameId} className="batch-name">
                  {e.name}
                </span>
                <span className={`batch-tag ${e.status}`}>{STATUS_LABEL[e.status]}</span>
              </div>
              {e.target && (
                <label className="batch-dest">
                  <span className="small muted">Collection</span>
                  <select
                    className="input"
                    value={e.target.targetKind === 'existing' ? `e:${e.target.existingId}` : 'new'}
                    disabled={props.reanalysing}
                    aria-label={`Collection pour ${e.name}`}
                    onChange={(ev) => {
                      const v = ev.target.value;
                      const newName = e.target!.newName || baseName(e.name);
                      props.onTarget(
                        e.index,
                        v === 'new' ? { targetKind: 'new', existingId: '', newName } : { targetKind: 'existing', existingId: v.slice(2), newName },
                      );
                    }}
                  >
                    <option value="new">Nouvelle collection « {e.target.newName || baseName(e.name)} »</option>
                    {props.collections.map((c) => (
                      <option key={c.collectionId} value={`e:${c.collectionId}`}>
                        Mettre à jour « {c.name} »
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {line && <p className="small muted">{e.status === 'nothing' ? 'Toutes les cartes sont déjà à jour.' : line}</p>}
              {e.reasons.map((r, i) => (
                <p key={`r${i}`} className="small batch-reason">
                  {r}
                </p>
              ))}
              {e.notes.map((n, i) => (
                <p key={`n${i}`} className="small muted">
                  {n}
                </p>
              ))}
            </li>
          );
        })}
      </ul>

      <div className="button-stack">
        <button type="button" className="btn secondary block" onClick={() => props.onSequential(all, 'batch')}>
          Vérifier fichier par fichier
        </button>
      </div>

      <div className="action-bar">
        {batch.some((e) => e.status === 'ready') ? (
          <button type="button" className="btn primary block" disabled={chosen.length === 0 || props.reanalysing} onClick={props.onConfirm}>
            {chosen.length === 0
              ? 'Aucun fichier sélectionné'
              : `Importer ${chosen.length > 1 ? `les ${chosen.length} fichiers` : 'le fichier'} (${plural(cards, 'carte', 'cartes')})`}
          </button>
        ) : toCheck > 0 ? (
          <button type="button" className="btn primary block" onClick={() => props.onSequential(batch.filter((e) => e.status === 'check').map((e) => e.index), 'batch')}>
            Vérifier {toCheck > 1 ? `les ${toCheck} fichiers` : 'le fichier'}
          </button>
        ) : (
          <button type="button" className="btn secondary block" onClick={props.onReset}>
            Rien à importer — terminer
          </button>
        )}
      </div>
    </div>
  );
}
