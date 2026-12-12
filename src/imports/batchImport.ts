// Retours d'essai du 7 décembre 2026 : import de plusieurs fichiers CSV validé en une seule fois.
// Chaque fichier est analysé avec les réglages automatiques (colonnes reconnues, destination proposée). Les fichiers sans
// difficulté sont importés ensemble ; ceux qui demandent un choix restent à vérifier dans le parcours fichier par fichier.
// Chaque fichier est enregistré dans sa propre transaction (commitImport) : un échec n'annule que le fichier concerné.
// 12 décembre 2026 (demande d'Al) : la collection proposée pour chaque fichier peut être changée sur cet écran
// (nouvelle collection ou mise à jour d'une collection existante) ; l'analyse est alors refaite.
import type { Card } from '../domain/types';
import type { LabelRule } from '../taxonomy/labelMerge';
import { autoDetectMapping, validateMapping } from './columnMapping';
import type { ParsedCsv } from './csvParse';
import { analyseFile, defaultTarget, type AnalysisParams, type AnalysisResult } from './importFlow';

export interface BatchFile {
  name: string;
  parsed?: ParsedCsv;
  readError?: string;
}

export interface BatchCollection {
  collectionId: string;
  name: string;
  sourceFiles: readonly string[];
  manual?: boolean;
}

/** Destination d'un fichier : nouvelle collection (nom proposé) ou collection existante */
export interface BatchTarget {
  targetKind: 'new' | 'existing';
  existingId: string;
  newName: string;
}

/** ready : importable en une fois ; nothing : aucun changement ; check : à vérifier dans le parcours détaillé */
export type BatchStatus = 'ready' | 'nothing' | 'check';

export interface BatchEntry {
  /** Position du fichier dans la sélection */
  index: number;
  name: string;
  status: BatchStatus;
  /** Motifs d'une vérification individuelle (statut « check ») */
  reasons: string[];
  /** Informations sans conséquence sur le statut (lignes exclues, avertissements de lecture) */
  notes: string[];
  /** Destination lisible, vide si le fichier n'a pas pu être lu */
  destination: string;
  existing: boolean;
  /** Destination retenue (proposée ou choisie), absente si le fichier n'a pas pu être lu */
  target?: BatchTarget;
  analysis?: AnalysisResult;
  /** Cartes écrites par l'import : nouvelles + modifiées */
  toWrite: number;
}

/** Nom proposé pour une nouvelle collection */
export function baseName(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
}

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('fr-FR')} ${n > 1 ? many : one}`;

/** Analyse chaque fichier avec les réglages automatiques, sans rien écrire. */
export async function planBatch(
  files: readonly BatchFile[],
  collections: readonly BatchCollection[],
  loadExisting: (collectionId: string) => Promise<Card[]>,
  rules: readonly LabelRule[] = [],
  /** Destinations choisies par l'utilisateur, par position du fichier ; les autres fichiers gardent la proposition */
  targets?: ReadonlyMap<number, BatchTarget>,
): Promise<BatchEntry[]> {
  const prepared = files.map((f, index) => {
    const entry: BatchEntry = { index, name: f.name, status: 'ready', reasons: [], notes: [], destination: '', existing: false, toWrite: 0 };
    if (f.readError || !f.parsed) {
      entry.status = 'check';
      entry.reasons.push(`Lecture impossible : ${f.readError ?? 'fichier illisible'}.`);
      return { entry, params: null };
    }
    if (f.parsed.fatal) {
      entry.status = 'check';
      entry.reasons.push(`Fichier refusé : ${f.parsed.fatal}`);
      return { entry, params: null };
    }
    const mapping = autoDetectMapping(f.parsed.headers);
    const problems = validateMapping(mapping, {});
    const chosen = targets?.get(index);
    const valid = chosen && (chosen.targetKind === 'new' ? chosen.newName.trim() !== '' : collections.some((c) => c.collectionId === chosen.existingId));
    const t = valid ? chosen : defaultTarget(f.name, collections, baseName(f.name));
    const target = t.targetKind === 'existing' ? collections.find((c) => c.collectionId === t.existingId) : undefined;
    entry.existing = !!target;
    entry.target = { targetKind: t.targetKind, existingId: t.existingId, newName: t.newName };
    entry.destination = target ? `Mise à jour de « ${target.name} »` : `Nouvelle collection « ${t.newName || f.name} »`;
    if (problems.length > 0) {
      entry.status = 'check';
      entry.reasons.push(`Colonnes à vérifier : ${problems.map((p) => p.message).join(' ')}`);
      return { entry, params: null };
    }
    const params: AnalysisParams = { mapping, fixed: {}, ambiguousAsOpen: false, targetKind: t.targetKind, existingId: t.existingId, newName: t.newName };
    for (const w of f.parsed.warnings) entry.notes.push(w);
    return { entry, params };
  });

  // Deux fichiers de la sélection vers la même collection : le choix revient à l'utilisateur
  const destKey = (p: AnalysisParams) => (p.targetKind === 'existing' ? `e:${p.existingId}` : `n:${p.newName.trim().toLocaleLowerCase('fr')}`);
  const counts = new Map<string, number>();
  for (const { params } of prepared) if (params) counts.set(destKey(params), (counts.get(destKey(params)) ?? 0) + 1);

  const out: BatchEntry[] = [];
  for (const { entry, params } of prepared) {
    if (!params) {
      out.push(entry);
      continue;
    }
    if ((counts.get(destKey(params)) ?? 0) > 1) {
      entry.status = 'check';
      entry.reasons.push(
        params.targetKind === 'existing'
          ? 'Plusieurs fichiers de la sélection mettraient à jour la même collection.'
          : 'Plusieurs fichiers de la sélection porteraient le même nom de collection.',
      );
    }
    try {
      const a = await analyseFile(files[entry.index]!.parsed!, params, loadExisting, rules);
      entry.analysis = a;
      const { plan, build, issues } = a;
      entry.toWrite = plan.toAdd.length + plan.toUpdate.length;
      const excluded = issues.filter((i) => i.severity === 'error').length;
      const ambiguous = issues.filter((i) => i.kind === 'ambiguous-mcq' && i.severity === 'error').length;
      if (excluded > 0) {
        entry.notes.push(
          `${plural(excluded, 'ligne exclue', 'lignes exclues')}${ambiguous > 0 ? `, dont ${plural(ambiguous, 'QCM non analysable', 'QCM non analysables')}` : ''}.`,
        );
      }
      for (const w of build.fileWarnings) entry.notes.push(w);
      if (a.remapped > 0) entry.notes.push(`${plural(a.remapped, 'carte reclassée', 'cartes reclassées')} selon vos fusions de libellés.`);
      if (build.drafts.length === 0) {
        entry.status = 'check';
        entry.reasons.push('Aucune carte valide dans ce fichier.');
      }
      const edited = plan.toUpdate.filter((u) => u.existing.editedAt).length;
      if (edited > 0) {
        entry.status = 'check';
        entry.reasons.push(
          `${plural(edited, 'carte modifiée', 'cartes modifiées')} dans l'application ${edited > 1 ? 'seraient remplacées' : 'serait remplacée'} par la version du fichier.`,
        );
      }
      if (params.targetKind === 'existing' && plan.addedWithoutId > 0) {
        entry.status = 'check';
        entry.reasons.push(
          `${plural(plan.addedWithoutId, 'carte sans identifiant serait ajoutée', 'cartes sans identifiant seraient ajoutées')} comme nouvelle${plan.addedWithoutId > 1 ? 's' : ''} : doublons possibles.`,
        );
      }
      if (entry.status === 'ready' && entry.toWrite === 0) entry.status = 'nothing';
    } catch (e) {
      entry.status = 'check';
      entry.reasons.push(`Analyse impossible : ${e instanceof Error ? e.message || e.name : String(e)}`);
    }
    out.push(entry);
  }
  return out;
}

export interface BatchResult<T> {
  index: number;
  name: string;
  outcome?: T;
  error?: string;
}

/** Enregistre les fichiers l'un après l'autre ; un échec n'empêche pas les fichiers suivants. */
export async function runBatch<T>(
  entries: readonly BatchEntry[],
  commit: (entry: BatchEntry) => Promise<T>,
  onProgress?: (done: number, total: number) => void,
): Promise<BatchResult<T>[]> {
  const results: BatchResult<T>[] = [];
  for (const [i, entry] of entries.entries()) {
    onProgress?.(i, entries.length);
    try {
      results.push({ index: entry.index, name: entry.name, outcome: await commit(entry) });
    } catch (e) {
      results.push({ index: entry.index, name: entry.name, error: e instanceof Error ? e.message || e.name : String(e) });
    }
  }
  onProgress?.(entries.length, entries.length);
  return results;
}
