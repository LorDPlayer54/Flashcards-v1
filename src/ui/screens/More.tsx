// Plus (refonte V2) : rubriques et sous-écrans. Paramètres et données : temps de révision (v1.3), affichage, tests libres, imports,
// collections, sauvegarde, application et stockage local. Aucune nouvelle donnée n'est enregistrée.
import { useEffect, useState, type ReactNode } from 'react';
import { APP_VERSION } from '../../appVersion';
import { checkForUpdate, promptInstall, usePwa } from '../../pwa/register';
import { backupDateLabel } from '../../backup/export';
import { BACKUP_FILE_NAME, browserSaveEnv, finishSave, forgetBackupLocation, lastBackupOf, rememberedBackupFile, startSave, type Prepared, type SaveOutcome } from '../../backup/saveBackup';
import { setSetting } from '../../storage/repo';
import { DailyTimePicker, minutesLabel } from './DailyTime';
import { AiCards } from './AiCards';
import { CORRECTION_PREF_KEY, loadCorrectionPref } from '../../settings/preferences';
import type { CorrectionMode } from '../../domain/types';
import { useApp } from '../AppContext';
import { CollectionsManager } from '../components/CollectionsManager';
import { errorMessage, Icon, plural, Segmented, Switch, TopBar } from '../components/common';
import { href, type Route } from '../router';
import type { MarkKey } from '../../theme/art/types';
import { Mark } from '../../theme/SeasonArt';

interface StorageInfo {
  usage?: number;
  quota?: number;
  persisted?: boolean;
}

// v1.3 : la page « quota » (nouvelles cartes par jour) devient « time » (temps de révision par jour)
type Page = 'home' | 'time' | 'appearance' | 'testing' | 'import' | 'ai' | 'collections' | 'backup' | 'app';
const PAGES: Page[] = ['home', 'time', 'appearance', 'testing', 'import', 'ai', 'collections', 'backup', 'app'];
const CORRECTION_LABELS: Record<CorrectionMode, string> = { immediate: 'Immédiate', end: 'À la fin' };
const THEME_LABELS = { system: 'Auto', light: 'Clair', dark: 'Sombre' } as const;

const mb = (n?: number) =>
  n === undefined ? '?' : `${(n / 1024 / 1024).toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} Mo`;

type IconName = Parameters<typeof Icon>[0]['name'];

/** Lot E : marques saisonnières des sous-pages (maquettes : Affichage macaron, Tests libres sucre d'orge…) */
const SUB_ART: Partial<Record<string, MarkKey[]>> = { time: ['cookie'], appearance: ['macaron'], testing: ['cane'], import: ['biscuit'], ai: ['macaron'], collections: ['cane'], backup: ['choc'] };

function SettingRow({ title, sub, icon, value, to, mark }: { title: string; sub: string; icon: IconName; value?: string; to: string; mark?: MarkKey }) {
  return (
    <li>
      <a className="setting-row" href={to}>
        <span className="setting-icon">
          <Icon name={icon} />
          {mark && <Mark name={mark} className="menu-mark" />}
        </span>
        <span className="setting-txt">
          <span className="setting-title">{title}</span>
          <span className="setting-sub">{sub}</span>
        </span>
        <span className="setting-end">
          {value && <span>{value}</span>}
          <Icon name="chevron" />
        </span>
      </a>
    </li>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="setting-group">
      <h2 className="setting-group-title">{title}</h2>
      <ul className="setting-list">{children}</ul>
    </section>
  );
}

export function More({ route }: { route: Route }) {
  const { db, metas, collections, appearance, setAppearance, dailyMinutes, setDailyMinutes } = useApp();
  const requested = route.query.get('p') as Page | null;
  const page: Page = requested && PAGES.includes(requested) ? requested : 'home';
  const pwa = usePwa();
  const [updateMsg, setUpdateMsg] = useState<string | null>(null);
  const [correctionPref, setCorrectionPref] = useState<CorrectionMode | null>(null);
  const [correctionError, setCorrectionError] = useState<string | null>(null);
  const [correctionSaving, setCorrectionSaving] = useState(false);
  const [storage, setStorage] = useState<StorageInfo>({});
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [timeStatus, setTimeStatus] = useState<string | null>(null);
  const [lastBackup, setLastBackup] = useState<{ at: string; confirmed: boolean } | null>(null);
  // v1.3 (lot C) : sauvegarde en attente d'une confirmation (contenu réduit) ou d'un nouveau toucher (iPhone)
  const [pending, setPending] = useState<{ kind: 'confirm' | 'tap'; prepared: Prepared } | null>(null);
  /** Chrome : fichier de sauvegarde déjà choisi sur cet appareil (« Changer l'emplacement ») */
  const [savedFile, setSavedFile] = useState<string | null>(null);
  const [recentAll, setRecentAll] = useState(false);
  const [selecting, setSelecting] = useState(false);

  // Message propre à chaque sous-écran
  useEffect(() => {
    setMessage(null);
    setTimeStatus(null);
    setPending(null);
  }, [page]);

  useEffect(() => {
    loadCorrectionPref(db)
      .then(setCorrectionPref)
      .catch((e: unknown) => setCorrectionError(`Lecture de la préférence impossible : ${errorMessage(e)}`));
    void rememberedBackupFile(db).then(setSavedFile);
    lastBackupOf(db)
      .then(setLastBackup)
      .catch(() => undefined);
  }, [db]);

  const refreshStorage = async () => {
    const info: StorageInfo = {};
    try {
      const est = await navigator.storage?.estimate?.();
      info.usage = est?.usage;
      info.quota = est?.quota;
      info.persisted = await navigator.storage?.persisted?.();
    } catch {
      // API non disponible sur ce navigateur
    }
    setStorage(info);
  };
  useEffect(() => {
    void refreshStorage();
  }, [metas.length]);

  const saveAppearance = async (next: typeof appearance) => {
    try {
      await setAppearance(next);
    } catch (e) {
      setMessage(`Réglage d'affichage non enregistré : ${errorMessage(e)}`);
    }
  };

  /** Le switch n'affiche la nouvelle valeur qu'une fois l'écriture confirmée. */
  const saveCorrectionPref = async (v: CorrectionMode) => {
    setCorrectionSaving(true);
    setCorrectionError(null);
    try {
      await setSetting(db, CORRECTION_PREF_KEY, v);
      setCorrectionPref(v);
    } catch (e) {
      setCorrectionError(`Préférence non enregistrée, le réglage précédent reste appliqué : ${errorMessage(e)}`);
    } finally {
      setCorrectionSaving(false);
    }
  };

  /** v1.3 : temps de révision par jour, enregistré dès qu'il est choisi */
  const saveTime = async (n: number) => {
    try {
      await setDailyMinutes(n);
      setTimeStatus(`Enregistré : ${minutesLabel(n)} de révision par jour.`);
    } catch (e) {
      setTimeStatus(`Réglage non enregistré : ${errorMessage(e)}`);
    }
  };

  const countByCollection = new Map<string, number>();
  for (const m of metas) countByCollection.set(m.collectionId, (countByCollection.get(m.collectionId) ?? 0) + 1);
  // Imports récents : noms de fichiers déjà enregistrés dans les collections (sans date : elle n'est pas conservée)
  const recentFiles = [...collections]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .flatMap((c) => [...c.sourceFiles].reverse().map((f, i) => ({ key: `${c.collectionId}:${i}`, file: f, collection: c.name })));

  /** v1.3 (lot C) : résultat d'une sauvegarde, annoncé sans jamais présenter comme réussi un enregistrement non confirmé */
  const showOutcome = (r: SaveOutcome) => {
    setPending(
      r.status === 'confirm' || r.status === 'tap' ? { kind: r.status, prepared: r.prepared } : null,
    );
    if (r.status === 'saved') void rememberedBackupFile(db).then(setSavedFile);
    // Version 1.3.0 : un résultat en une ligne, sans explication technique
    switch (r.status) {
      case 'saved':
        setLastBackup({ at: r.at, confirmed: true });
        setMessage(`Sauvegarde enregistrée le ${backupDateLabel(r.at)}.`);
        break;
      case 'downloaded':
        setLastBackup({ at: r.at, confirmed: false });
        setMessage('Sauvegarde téléchargée.');
        break;
      case 'unconfirmed':
        setLastBackup({ at: r.at, confirmed: false });
        setMessage('Sauvegarde transmise.');
        break;
      case 'cancelled':
        setMessage('Sauvegarde annulée.');
        break;
      case 'confirm':
        setMessage(null);
        break;
      case 'tap':
        setMessage('Touchez « Enregistrer la sauvegarde » pour choisir son emplacement.');
        break;
      case 'failed':
        setMessage('Sauvegarde impossible. Vos données ne sont pas modifiées ; réessayez.');
        break;
    }
  };

  const doSave = async () => {
    setBusy(true);
    setMessage(null);
    try {
      showOutcome(pending ? await finishSave(db, browserSaveEnv(), pending.prepared) : await startSave(db, browserSaveEnv()));
    } finally {
      setBusy(false);
    }
  };
  /** Chrome : la prochaine sauvegarde redemande l'emplacement */
  const changeLocation = async () => {
    await forgetBackupLocation(db).catch(() => undefined);
    setSavedFile(null);
    setPending(null);
    await doSave();
  };

  const askPersist = async () => {
    try {
      const ok = await navigator.storage?.persist?.();
      await refreshStorage();
      setMessage(ok ? 'Stockage protégé : le navigateur ne devrait plus effacer vos données automatiquement.' : "Le navigateur n'a pas accordé la protection du stockage.");
    } catch (e) {
      setMessage(`Demande de protection impossible : ${errorMessage(e)}`);
    }
  };

  const searchUpdate = async () => {
    try {
      setUpdateMsg((await checkForUpdate()) ? 'Recherche effectuée : si une nouvelle version existe, un bandeau vous proposera de mettre à jour.' : 'Recherche impossible ici (version de développement ou navigateur sans service worker).');
    } catch (e) {
      setUpdateMsg(`Recherche impossible (connexion nécessaire) : ${errorMessage(e)}`);
    }
  };

  const notice = message && (
    <p className="notice" role="status">
      {message}
    </p>
  );
  const sub = (title: string, lead: string, body: ReactNode, eyebrow?: string, showNotice = true) => (
    <div className={`page more-sub${selecting ? ' with-action-bar' : ''}`}>
      <TopBar title={title} back={href('more')} backLabel="Plus" lead={lead} eyebrow={eyebrow} art={SUB_ART[page]} />
      {showNotice && notice}
      {body}
    </div>
  );

  if (page === 'time') {
    return sub(
      'Temps de révision',
      'Choisissez combien de temps vous voulez réviser chaque jour.',
      <section className="panel">
        <h2 className="panel-title">Temps de révision par jour</h2>
        <DailyTimePicker value={dailyMinutes} onChoose={(n) => void saveTime(n)} />
        <p className="help" role="status">
          {timeStatus ??
            "Chaque jour, l'application vous propose de quoi remplir ce temps, en une ou plusieurs séances : révision du jour et révision personnalisée comptent ensemble. Les tests libres n'entrent pas dans ce temps."}
        </p>
      </section>,
    );
  }

  if (page === 'appearance') {
    const auto = appearance.theme === 'system';
    const deviceDark = typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)').matches;
    return sub(
      'Affichage',
      'Adaptez le confort de lecture à votre appareil.',
      <section className="panel">
        <div className="setting-line">
          <div>
            <b>Mode automatique</b>
            <small>Adapte le thème à l'apparence de l'appareil.</small>
          </div>
          <Switch
            label="Mode automatique"
            checked={auto}
            onChange={(on) => void saveAppearance({ ...appearance, theme: on ? 'system' : deviceDark ? 'dark' : 'light' })}
          />
        </div>
        {auto ? (
          <p className="help">Le thème suit actuellement l'appareil ({deviceDark ? 'sombre' : 'clair'}).</p>
        ) : (
          <>
            <h3 className="sub-label">Choisir une apparence</h3>
            <div className="seg-grid cols-2">
              <Segmented
                label="Thème"
                value={appearance.theme}
                onChange={(theme) => void saveAppearance({ ...appearance, theme })}
                options={[
                  { value: 'light', label: 'Mode clair' },
                  { value: 'dark', label: 'Mode sombre' },
                ]}
              />
            </div>
          </>
        )}
        <h3 className="sub-label">Taille du texte</h3>
        <div className="seg-grid cols-2">
          <Segmented
            label="Taille du texte"
            value={appearance.text}
            onChange={(text) => void saveAppearance({ ...appearance, text })}
            options={[
              { value: 'normal', label: 'Normale' },
              { value: 'large', label: 'Grande' },
            ]}
          />
        </div>
        <p className="help">La salutation et le décor de l'Accueil suivent l'heure locale, quel que soit le thème.</p>
      </section>,
    );
  }

  if (page === 'testing') {
    return sub(
      'Tests libres',
      'Choisissez quand les corrections apparaissent dans un nouveau test.',
      // Lot D : réglage présenté à plat, comme la maquette Réglages V3 (switch)
      <section className="setting-flat">
        <div className="setting-line">
          <div>
            <b>Corriger après chaque question</b>
            <small>{correctionPref === 'end' ? 'Les corrections apparaissent à la fin du test.' : 'La correction apparaît après chaque question.'}</small>
          </div>
          {correctionPref && (
            <Switch label="Corriger après chaque question" checked={correctionPref === 'immediate'} disabled={correctionSaving} onChange={(on) => void saveCorrectionPref(on ? 'immediate' : 'end')} />
          )}
        </div>
        <p className="help">Vous pourrez changer ce choix avant de commencer un test.</p>
        {correctionError && (
          <p className="notice error" role="alert">
            {correctionError}
          </p>
        )}
      </section>,
    );
  }

  // 12 décembre 2026 (demande d'Al) : texte prêt à copier pour qu'une IA prépare des cartes au bon format
  if (page === 'ai') {
    return sub('Créer des cartes avec une IA', 'Une IA peut préparer vos cartes dans un fichier prêt à importer.', <AiCards />, 'Gestion des cartes');
  }

  if (page === 'import') {
    const shown = recentAll ? recentFiles : recentFiles.slice(0, 3);
    return sub(
      'Importer un CSV',
      'Ajoutez des cartes à votre bibliothèque.',
      <>
        <a className="compact-picker" href={href('import')}>
          <span className="csv-mark large" aria-hidden="true">
            CSV
          </span>
          <span className="setting-txt">
            <span className="setting-title">Fichiers CSV</span>
            <span className="setting-sub">Choisir les fichiers à importer</span>
          </span>
          <span className="picker-button">Choisir</span>
        </a>
        <a className="compact-picker" href={href('more', { p: 'ai' })}>
          <span className="csv-mark large" aria-hidden="true">
            IA
          </span>
          <span className="setting-txt">
            <span className="setting-title">Créer des cartes avec une IA</span>
            <span className="setting-sub">Pas encore de fichier ? Un texte prêt à copier</span>
          </span>
          <span className="picker-button">Ouvrir</span>
        </a>
        <section className="more-block">
          <div className="simple-head">
            <h2>Imports récents</h2>
            {recentFiles.length > 3 && (
              <button type="button" className="text-button" aria-expanded={recentAll} onClick={() => setRecentAll((v) => !v)}>
                {recentAll ? 'Réduire' : `Voir tout (${recentFiles.length})`}
              </button>
            )}
          </div>
          {recentFiles.length === 0 ? (
            <p className="recent-empty">Aucun fichier importé.</p>
          ) : (
            <ul className="recent-list">
              {shown.map((f) => (
                <li key={f.key} className="recent-row">
                  <span className="csv-mark" aria-hidden="true">
                    CSV
                  </span>
                  <span className="recent-name">
                    <span title={f.file}>{f.file}</span>
                    <small>{f.collection}</small>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </>,
      'Gestion des cartes',
    );
  }

  if (page === 'collections') {
    return sub(
      'Collections',
      'Vos cartes regroupées par fichier importé.',
      <>
        <a className="compact-picker" href={href('more', { p: 'import' })}>
          <span className="csv-mark large" aria-hidden="true">
            CSV
          </span>
          <span className="setting-txt">
            <span className="setting-title">Importer un CSV</span>
            <span className="setting-sub">Ajouter des cartes à la bibliothèque</span>
          </span>
          <span className="picker-button">Importer</span>
        </a>
        <CollectionsManager collections={collections} onSelecting={setSelecting} />
      </>,
      'Gestion des cartes',
    );
  }

  if (page === 'backup') {
    const reduced = pending?.kind === 'confirm' ? pending.prepared : null;
    // Lot D : état et bouton réunis en tête, message de résultat juste dessous, explication ensuite
    return sub(
      'Sauvegarder mes données',
      'Une copie de votre bibliothèque, de votre progression et de vos réglages.',
      <>
        <section className="backup-card" aria-labelledby="backup-state">
          <div className="backup-state">
            <span className={`backup-mark${lastBackup ? ' ok' : ''}`} aria-hidden="true">
              <Icon name="protect" />
            </span>
            <div>
              <p className="backup-label" id="backup-state">
                Dernière sauvegarde
              </p>
              <p className="backup-date">{lastBackup ? backupDateLabel(lastBackup.at) : 'Aucune sur cet appareil'}</p>
            </div>
          </div>
          {reduced ? (
            <div className="backup-confirm" role="alertdialog" aria-labelledby="reduced-title" aria-describedby="reduced-text">
              <h2 id="reduced-title">{'Remplacer la sauvegarde précédente\u00a0?'}</h2>
              <p id="reduced-text">
                La nouvelle sauvegarde contient {plural(reduced.backup.counts.cards, 'carte', 'cartes')} et{' '}
                {plural(reduced.backup.counts.reviewLog, "ligne d'historique", "lignes d'historique")}. La précédente
                {reduced.previous?.at ? ` (${backupDateLabel(reduced.previous.at)})` : ''} en contenait {reduced.previous?.cards ?? 0} et{' '}
                {reduced.previous?.reviewLog ?? 0}. Si des données ont disparu de cet appareil, annulez : la sauvegarde précédente reste intacte.
              </p>
              <button type="button" className="btn primary block" disabled={busy} onClick={() => void doSave()}>
                Remplacer la sauvegarde
              </button>
              <button
                type="button"
                className="btn secondary block"
                disabled={busy}
                onClick={() => {
                  setPending(null);
                  setMessage('Sauvegarde précédente conservée : rien n\'a été enregistré.');
                }}
              >
                Annuler
              </button>
            </div>
          ) : (
            <>
              <button type="button" className="btn primary block backup-button" disabled={busy || metas.length === 0} onClick={() => void doSave()}>
                {busy ? 'Sauvegarde en cours…' : pending?.kind === 'tap' ? 'Enregistrer la sauvegarde' : 'Sauvegarder mes données'}
              </button>
              {savedFile && !pending && (
                <p className="backup-place">
                  <button type="button" className="text-button" disabled={busy || metas.length === 0} onClick={() => void changeLocation()}>
                    Changer l'emplacement
                  </button>
                </p>
              )}
            </>
          )}
          {message && (
            <p className="backup-result" role="status">
              {message}
            </p>
          )}
          {metas.length === 0 && <p className="help">La bibliothèque est vide : rien à sauvegarder pour l'instant.</p>}
        </section>
        <p className="help backup-about">
          Un seul fichier, « {BACKUP_FILE_NAME} », remplacé à chaque sauvegarde : cartes et collections, progression de chaque carte, historique des
          révisions, tests, programme étudié et réglages. Conservez-le de préférence hors du téléphone (ordinateur, cloud) ; il se restaure sur un autre
          navigateur ou appareil.
        </p>
      </>,
      undefined,
      false,
    );
  }

  if (page === 'app') {
    return sub(
      'Application',
      "Retrouvez les informations d'installation et de fonctionnement hors connexion.",
      <>
        <section className="panel tight">
          <p className="entry">
            <span>Version</span>
            <b>
              {APP_VERSION}
              {pwa.standalone ? ' · installée' : ''}
            </b>
          </p>
          <p className="entry">
            <span>Hors connexion</span>
            <b>{pwa.offlineReady ? 'Prête' : pwa.supported ? 'Préparation…' : 'Non disponible ici'}</b>
          </p>
          <p className="entry">
            <span>Connexion</span>
            <b>{pwa.online ? 'En ligne' : 'Hors ligne'}</b>
          </p>
        </section>
        {pwa.canInstall && (
          <button type="button" className="btn primary block" onClick={() => void promptInstall()}>
            Installer l'application
          </button>
        )}
        {!pwa.standalone && (
          <details className="panel install-help">
            <summary>Installer sur le téléphone</summary>
            <p>
              <strong>Android (Chrome)</strong> : menu ⋮ › « Installer l'application » ou « Ajouter à l'écran d'accueil ».
              <br />
              <strong>iPhone (Safari)</strong> : bouton Partager › « Sur l'écran d'accueil ».
              <br />
              Ouvrez ensuite l'application depuis son icône : elle fonctionne sans connexion.
            </p>
          </details>
        )}
        <button type="button" className="btn secondary block" onClick={() => void searchUpdate()} disabled={!pwa.online}>
          Rechercher une mise à jour
        </button>
        {updateMsg && <p className="help">{updateMsg}</p>}

        <section className="panel">
          <h2 className="panel-title">Stockage local</h2>
          <p className="entry">
            <span>Utilisé</span>
            <b>
              {mb(storage.usage)} sur {mb(storage.quota)}
            </b>
          </p>
          <p className="entry">
            <span>Protection contre l'effacement</span>
            <b>{storage.persisted === undefined ? 'Inconnue' : storage.persisted ? 'Activée' : 'Non activée'}</b>
          </p>
          {storage.persisted === false && (
            <button type="button" className="btn secondary block" onClick={() => void askPersist()}>
              Demander la protection du stockage
            </button>
          )}
          <p className="panel-copy">
            Les données restent sur cet appareil, dans ce navigateur. Elles ne sont pas synchronisées entre téléphone et ordinateur : pour changer
            d'appareil, faites une sauvegarde sur l'ancien et restaurez-la sur le nouveau. Travailler sur deux copies en parallèle crée deux historiques
            divergents.
          </p>
        </section>
        <p className="muted small center">Flashcard · version {APP_VERSION} · aucune donnée envoyée sur Internet</p>
      </>,
    );
  }

  return (
    <div className="page more-home">
      <TopBar title="Plus" eyebrow="Flashcard" lead="Vos outils, vos préférences et vos données, au même endroit." art={['ginger']} artBesideTitle />
      {notice}
      <div className="safeguard">
        <span className="setting-icon">
          <Icon name="protect" />
        </span>
        <span>
          <strong>Vos données restent sur cet appareil</strong>
          <small>
            Une sauvegarde permet de les transférer ou de les conserver.
            {lastBackup ? ` Dernière : ${new Date(lastBackup.at).toLocaleDateString('fr-FR')}.` : ''}
          </small>
        </span>
      </div>
      <Group title="Votre apprentissage">
        <SettingRow title="Mon programme étudié" mark="cookie" sub="Gérer les notions déjà vues en cours" icon="book" to={href('program')} />
        <SettingRow
          title="Temps de révision par jour" mark="choc"
          sub="Durée de vos révisions quotidiennes"
          icon="layers"
          value={dailyMinutes === null ? undefined : `${dailyMinutes} min`}
          to={href('more', { p: 'time' })}
        />
      </Group>
      <Group title="Gestion des cartes">
        <SettingRow title="Importer un CSV" mark="biscuit" sub="Ajouter des cartes depuis un ou plusieurs fichiers" icon="import" to={href('more', { p: 'import' })} />
        <SettingRow title="Créer des cartes avec une IA" mark="macaron" sub="Un texte prêt à copier dans votre IA" icon="layers" to={href('more', { p: 'ai' })} />
        <SettingRow title="Créer ou modifier des cartes" mark="choc" sub="Nouvelle carte, recherche et modification" icon="edit" to={href('cards')} />
        <SettingRow title="Collections" mark="cookie" sub="Voir et supprimer des cartes ou des collections" icon="library" to={href('more', { p: 'collections' })} />
        <SettingRow title="Gérer les libellés" mark="cane" sub="Renommer ou fusionner des libellés" icon="merge" to={href('labels')} />
      </Group>
      <Group title="Préférences">
        <SettingRow title="Affichage" mark="macaron" sub="Thème et taille du texte" icon="palette" value={THEME_LABELS[appearance.theme]} to={href('more', { p: 'appearance' })} />
        <SettingRow
          title="Tests libres" mark="ginger"
          sub="Correction proposée par défaut"
          icon="sliders"
          value={correctionPref ? CORRECTION_LABELS[correctionPref] : undefined}
          to={href('more', { p: 'testing' })}
        />
      </Group>
      <Group title="Mes données">
        <SettingRow title="Sauvegarder mes données" mark="choc" sub="Un seul fichier, remplacé à chaque sauvegarde" icon="download" to={href('more', { p: 'backup' })} />
        <SettingRow title="Restaurer une sauvegarde" mark="biscuit" sub="Remplacer les données après vérification" icon="restore" to={href('restore')} />
      </Group>
      <Group title="Aide">
        <SettingRow title="Guide" mark="truffle" sub="Dix articles pour tout comprendre" icon="book" to={href('guide')} />
      </Group>
      <Group title="À propos">
        <SettingRow title="Application" mark="marshmallow" sub="Installation, hors ligne, mises à jour et stockage" icon="app" to={href('more', { p: 'app' })} />
      </Group>
      <p className="muted small center">Les informations et réglages sont conservés localement dans l'application.</p>
    </div>
  );
}
