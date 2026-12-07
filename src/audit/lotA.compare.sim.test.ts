// LOT A corrigé (décembre 2026) : simulations comparatives d'un an, avec le CODE DE PRODUCTION complet (stockage
// IndexedDB, lancement des séances, enregistrement de chaque réponse, tests libres), pour trois versions :
//  - 1.2.0 : sources de la version publiée (dossier donné par SIM_V120, par exemple une copie de la branche 1.2.0) ;
//    l'utilisateur fait le temps choisi (1 minute par passage) dans la séance proposée, puis s'arrête ;
//  - 1.3 sans accélération : code du lot A corrigé, décision d'accélération forcée au rythme normal (substitution
//    faite par ce fichier de simulation seulement, l'application n'a aucun réglage de ce type) ;
//  - 1.3 avec accélération et contrôle automatique : code du lot A corrigé, inchangé.
// Lancement : SIM=1 SIM_V120=/chemin/vers/1.2.0/src npx vitest run src/audit/lotA.compare.sim.test.ts --testTimeout=0
// Sélection possible : SIM_ONLY=<nom de scénario> ; résultats ajoutés au fichier SIM_OUT (JSON lignes).
// Non exécutée par `npm test`.
//
// HYPOTHÈSES (ne viennent pas du code de l'application) :
//  - mémoire : rappel 0,9^(t/S), S croît à chaque réussite (facilité propre à chaque carte), chute après un échec ;
//  - transfert : une nouvelle carte d'une notion déjà comprise part avec une stabilité et une probabilité de réussite
//    plus élevées, selon un coefficient τ (fort 0,8, moyen 0,4, faible 0,1) et la compréhension actuelle de la notion
//    (rappel moyen de ses cartes déjà vues) ;
//  - toutes les cartes sont des questions ouvertes ; les tirages aléatoires sont propres à chaque carte et à chaque
//    jour, donc identiques d'une version à l'autre pour une même carte vue le même jour.
// Les nombres absolus dépendent de ces hypothèses ; les comparaisons entre versions, à hypothèses égales, sont l'objet.
import 'fake-indexeddb/auto';
import { appendFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { TestSession } from '../domain/types';
import type { CardDraft } from '../imports/buildCards';
import { buildCards } from '../imports/buildCards';
import * as repo13 from '../storage/repo';
import { openFlashcardsDb as open13 } from '../storage/db';
import { advance, createSession, currentCardId, recordAnswer, selfEvaluate } from '../tests/session';
import { SessionController } from '../tests/sessionController';
import { ROOT_ID } from '../taxonomy/tree';
import { ACCEL_OUTCOMES_KEY, levelAllowed, parseSamples } from '../review/acceleration';
import { passagesFromLog } from '../review/queue';
import { addDays, daysBetween, type Rating, type ReviewLogEntry, type ReviewState } from '../review/schedule';

const flags = vi.hoisted(() => ({ noAccel: false }));
vi.mock('../review/acceleration', async (importOriginal) => {
  const m = await importOriginal<typeof import('../review/acceleration')>();
  return { ...m, chooseTarget: (...a: Parameters<typeof m.chooseTarget>) => (flags.noAccel ? 0 : m.chooseTarget(...a)) };
});

const RUN = process.env.SIM === '1';
const DAYS = Number(process.env.SIM_DAYS ?? 365);
const START = '2027-01-04';
const SIZE = Number(process.env.SIM_SIZE ?? 3000);

// ---------- Hasard reproductible ----------

function hash(...parts: (string | number)[]): number {
  let h = 0x811c9dc5;
  const s = parts.join('|');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

// ---------- Bibliothèque ----------

interface Lib {
  drafts: CardDraft[];
  notionOf: number[];
  subjectOf: number[];
  notions: number;
}
function makeLibrary(seed: number): Lib {
  const rows: string[][] = [];
  const notionOf: number[] = [];
  const subjectOf: number[] = [];
  let n = 0;
  while (rows.length < SIZE) {
    const k = 4 + Math.floor(hash(seed, 'taille', n) * 13);
    const x = hash(seed, 'matiere', n);
    const subject = x < 0.4 ? 0 : x < 0.7 ? 1 : x < 0.9 ? 2 : 3; // matières de tailles 40 / 30 / 20 / 10 %
    for (let j = 0; j < k && rows.length < SIZE; j++) {
      rows.push([`E${rows.length}`, `Matière ${subject}`, 'Thème', `Notion ${n}`, `Question ${rows.length}`, 'Réponse']);
      notionOf.push(n);
      subjectOf.push(subject);
    }
    n++;
  }
  const drafts = buildCards(rows, { externalId: 0, matiere: 1, theme: 2, notion: 3, question: 4, reponse: 5 }, {}).drafts;
  return { drafts, notionOf, subjectOf, notions: n };
}

// ---------- Modèle de l'élève (hypothèse) ----------

class Student {
  readonly mem = new Map<number, { S: number; last: number }>();
  constructor(
    private readonly lib: Lib,
    private readonly tau: number,
    private readonly seed: number,
  ) {}
  private facility(i: number) {
    return 0.7 + 0.6 * hash(this.seed, 'facilite', i);
  }
  private notionState(n: number, day: number, except: number) {
    let sumR = 0;
    let sumS = 0;
    let count = 0;
    for (const [i, m] of this.mem) {
      if (i === except || this.lib.notionOf[i] !== n) continue;
      sumR += Math.pow(0.9, (day - m.last) / m.S);
      sumS += m.S;
      count++;
    }
    return count ? { U: sumR / count, meanS: sumS / count } : { U: 0, meanS: 0 };
  }
  /** Exposition d'une carte (révision ou test libre) ; renvoie la note donnée */
  answer(i: number, day: number, salt: string): Rating {
    const m = this.mem.get(i);
    const u1 = hash(this.seed, salt, i, day, 1);
    const u2 = hash(this.seed, salt, i, day, 2);
    const f = this.facility(i);
    if (!m) {
      const { U, meanS } = this.notionState(this.lib.notionOf[i]!, day, i);
      const pAgain = 0.2 * (1 - this.tau * U);
      const rating: Rating = u1 < pAgain ? 'again' : u2 < 0.12 ? 'hard' : u2 < 0.85 ? 'good' : 'easy';
      const base = { again: 1, hard: 2, good: 4, easy: 8 }[rating] * f;
      this.mem.set(i, { S: rating === 'again' ? base : Math.max(base, this.tau * U * meanS * 0.8), last: day });
      return rating;
    }
    const R = Math.pow(0.9, (day - m.last) / m.S);
    if (day === m.last) return 'good'; // même jour (reprise) : réussite sans effet de mémoire
    m.last = day;
    if (u1 >= R) {
      m.S = Math.max(1, m.S * 0.3);
      return 'again';
    }
    const [ph, pe] = R < 0.8 ? [0.35, 0.05] : R < 0.9 ? [0.2, 0.1] : [0.1, 0.25];
    const rating: Rating = u2 < ph ? 'hard' : u2 < ph + pe ? 'easy' : 'good';
    m.S = m.S * (1 + f * { hard: 0.5, good: 1, easy: 1.5 }[rating as 'hard' | 'good' | 'easy'] * 1.2 * Math.exp(2 * (1 - R)));
    return rating;
  }
  /** Rappel à la fin de l'année */
  recallAt(i: number, day: number) {
    const m = this.mem.get(i);
    return m ? Math.pow(0.9, (day - m.last) / m.S) : 0;
  }
}

// ---------- Versions ----------

type Repo = typeof repo13;
interface Version {
  name: string;
  open(name: string): Promise<Awaited<ReturnType<typeof open13>>>;
  repo: Repo;
  noAccel: boolean;
  v120: boolean;
}

async function versions(): Promise<Version[]> {
  const out: Version[] = [];
  const v120 = process.env.SIM_V120;
  if (v120) {
    const r = (await import(/* @vite-ignore */ `${v120}/storage/repo.ts`)) as Repo;
    const d = (await import(/* @vite-ignore */ `${v120}/storage/db.ts`)) as { openFlashcardsDb: typeof open13 };
    out.push({ name: '1.2.0', open: d.openFlashcardsDb, repo: r, noAccel: false, v120: true });
  }
  out.push({ name: '1.3 sans accélération', open: open13, repo: repo13, noAccel: true, v120: false });
  out.push({ name: '1.3 avec accélération', open: open13, repo: repo13, noAccel: false, v120: false });
  return out;
}

// ---------- Scénarios ----------

interface Scenario {
  name: string;
  minutes: number;
  /** Jours sans révision (k = numéro du jour) */
  off?: (k: number) => boolean;
  /** Tests libres : deux jours par semaine, 8 cartes jamais vues (notions plus loin dans le programme) et 7 déjà vues */
  freeTests?: boolean;
}
const SCENARIOS: Scenario[] = [
  { name: 'régulier 20 min', minutes: 20 },
  { name: 'régulier 45 min', minutes: 45 },
  { name: 'irrégulier 30 min (week-ends libres, coupure de 10 jours)', minutes: 30, off: (k) => k % 7 === 5 || k % 7 === 6 || (k >= 180 && k < 190) },
  { name: 'tests libres 30 min', minutes: 30, freeTests: true },
];
const PROFILES = [
  { name: 'transfert fort', tau: 0.8 },
  { name: 'transfert moyen', tau: 0.4 },
  { name: 'transfert faible', tau: 0.1 },
];

// ---------- Une simulation ----------

let dbCount = 0;
async function simulate(v: Version, sc: Scenario, profile: { name: string; tau: number }, seed: number) {
  flags.noAccel = v.noAccel;
  const lib = makeLibrary(seed);
  const student = new Student(lib, profile.tau, seed);
  const db = await v.open(`sim-${++dbCount}`);
  const r = v.repo;
  const t0 = `${addDays(START, -1)}T08:00:00.000Z`;
  await r.commitImport(db, { kind: 'new', name: 'Bibliothèque' }, 'bibliotheque.csv', lib.drafts, t0);
  const cards = await r.getCardsOfCollection(db, (await r.listCollections(db))[0]!.collectionId);
  const indexOf = new Map(cards.map((c) => [c.cardId, Number(c.externalId!.slice(1))]));
  const idOf = new Map(cards.map((c) => [Number(c.externalId!.slice(1)), c.cardId]));
  await r.saveStudiedProgram(db, new Set(cards.map((c) => c.pathKey)), t0);
  if (!v.v120) await r.setDailyMinutes(db, sc.minutes);

  const passages: number[] = [];
  const backlogBySubject: number[][] = [[], [], [], []];
  let level = { 14: true, 30: true } as Record<14 | 30, boolean>;
  const suspensions = { 14: 0, 30: 0 };
  const reactivations = { 14: 0, 30: 0 };
  const daysSuspended = { 14: 0, 30: 0 };

  for (let k = 0; k < DAYS; k++) {
    const today = addDays(START, k);
    const now = (h: number, m = 0) => `${today}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000Z`;
    // Retard par matière (cartes dont l'échéance est dépassée), avant la séance du jour
    const states = (await db.getAll('reviewStates')) as ReviewState[];
    const overdue = [0, 0, 0, 0];
    for (const st of states) if (st.dueDay < today) overdue[lib.subjectOf[indexOf.get(st.cardId)!]!]!++;
    overdue.forEach((x, s) => backlogBySubject[s]!.push(x));

    if (!sc.off?.(k)) {
      const running = (await r.getInProgressSessions(db)).map((s) => s.sessionId);
      const req = { nodeId: ROOT_ID, scopeLabel: 'Tout', confirmedReplace: running, today, now: now(9) };
      let res = await r.startReviewSession(db, { ...req, expectedQueue: [] });
      if (res.status === 'changed') res = await r.startReviewSession(db, { ...req, expectedQueue: res.plan.queue });
      if (res.status === 'started') {
        let s: TestSession = res.session;
        const ctl = new SessionController(s, (x) => r.saveRevisionTransition(db, x, today, now(10)) as Promise<TestSession | void>);
        let done = 0;
        while (s.status === 'in_progress' && !(v.v120 && done >= sc.minutes)) {
          const id = currentCardId(s)!;
          const rating = student.answer(indexOf.get(id)!, k, 'revision');
          const out = await ctl.apply(advance(recordAnswer(s, id, selfEvaluate(rating, now(10, done % 60))), now(10, done % 60)));
          if (out.status !== 'saved') throw new Error(`${v.name} : ${out.status}`);
          s = out.session;
          done++;
        }
      } else if (res.status !== 'empty') throw new Error(`${v.name} : lancement ${res.status}`);
      // Tests libres (hors temps du jour)
      if (sc.freeTests && (k % 7 === 1 || k % 7 === 4)) {
        const seen = new Set(states.map((st) => indexOf.get(st.cardId)!));
        const known = [...seen].filter((i) => hash(seed, 'libre', i, k) < 0.05).slice(0, 7);
        const maxSeen = seen.size ? Math.max(...seen) : 0;
        const ahead: number[] = [];
        for (let i = maxSeen + 40; i < lib.drafts.length && ahead.length < 8; i += 3) if (!seen.has(i)) ahead.push(i);
        const ids = [...known, ...ahead].map((i) => idOf.get(i)!);
        if (ids.length) {
          let t: TestSession = createSession({ kind: 'node', nodeId: ROOT_ID }, 'Test', { count: null, format: 'all', order: 'library' }, ids, now(18), 'libre');
          await r.startNewSession(db, t, now(18));
          const ctl = new SessionController(t, (x) => r.saveEvaluatedTransition(db, x, today, now(18)) as Promise<TestSession | void>);
          while (t.status === 'in_progress') {
            const id = currentCardId(t)!;
            const rating = student.answer(indexOf.get(id)!, k, 'libre');
            const out = await ctl.apply(advance(recordAnswer(t, id, selfEvaluate(rating, now(18))), now(18)));
            if (out.status !== 'saved') throw new Error(`${v.name} : test libre ${out.status}`);
            t = out.session;
          }
        }
      }
    }
    const dayLog = (await db.getAllFromIndex('reviewLog', 'byDay', today)) as ReviewLogEntry[];
    passages.push(sc.off?.(k) ? -1 : passagesFromLog(dayLog, today));
    // Contrôle automatique (1.3) : suspensions et réactivations des paliers
    if (!v.v120) {
      const samples = parseSamples((await r.getSetting(db, ACCEL_OUTCOMES_KEY, null)) as unknown);
      for (const L of [14, 30] as const) {
        const allowed = levelAllowed(samples, L, addDays(today, 1));
        if (level[L] && !allowed) suspensions[L]++;
        if (!level[L] && allowed) reactivations[L]++;
        if (!allowed) daysSuspended[L]++;
        level = { ...level, [L]: allowed };
      }
    }
  }

  // ---------- Mesures sur les données produites par l'application ----------
  const log = (await db.getAll('reviewLog')) as ReviewLogEntry[];
  const end = addDays(START, DAYS);
  const firstPass = log.filter((e) => e.mode !== 'libre' && !e.repeat);
  const introducedIds = new Set(firstPass.map((e) => e.cardId));
  const notionsIntro = new Set([...introducedIds].map((id) => lib.notionOf[indexOf.get(id)!]));
  const reviewsOfKnown = firstPass.filter((e) => e.previousDueDay !== undefined);
  const byCard = new Map<string, ReviewLogEntry[]>();
  for (const e of log.slice().sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))) {
    if (e.repeat || e.noEffect) continue;
    const list = byCard.get(e.cardId);
    if (list) list.push(e);
    else byCard.set(e.cardId, [e]);
  }
  const accel = { 0: { n: 0, failed: 0 }, 14: { n: 0, failed: 0 }, 30: { n: 0, failed: 0 } };
  for (const entries of byCard.values())
    entries.forEach((e, j) => {
      if (e.accel === undefined || !entries[j + 1]) return;
      accel[e.accel].n++;
      if (entries[j + 1]!.rating === 'again') accel[e.accel].failed++;
    });
  const active = passages.filter((x) => x >= 0);
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  const recall = lib.drafts.map((_, i) => student.recallAt(i, DAYS));
  const sizes = new Map<number, number>();
  const solid = new Map<number, number>();
  recall.forEach((R, i) => {
    const nn = lib.notionOf[i]!;
    sizes.set(nn, (sizes.get(nn) ?? 0) + 1);
    if (R >= 0.9) solid.set(nn, (solid.get(nn) ?? 0) + 1);
  });
  // Retard réel à la révision (jours entre l'échéance et la révision), par matière
  const lateness: number[][] = [[], [], [], []];
  for (const e of firstPass)
    if (e.previousDueDay !== undefined && e.previousDueDay < e.day) lateness[lib.subjectOf[indexOf.get(e.cardId)!]!]!.push(daysBetween(e.previousDueDay, e.day));
  const longestBacklog = backlogBySubject.map((xs) => {
    let best = 0;
    let cur = 0;
    for (const x of xs) {
      cur = x > 0 ? cur + 1 : 0;
      best = Math.max(best, cur);
    }
    return best;
  });
  db.close();
  return {
    version: v.name,
    scenario: sc.name,
    profil: profile.name,
    seed,
    jours: DAYS,
    finAnnee: end,
    passagesParJourMoyen: +avg(active).toFixed(2),
    passagesMin: Math.min(...active),
    passagesMax: Math.max(...active),
    joursAuDessusDuTemps: active.filter((x) => x > sc.minutes).length,
    joursEnDessousDuTemps: active.filter((x) => x < sc.minutes).length,
    joursActifs: active.length,
    nouvellesCartes: introducedIds.size,
    nouvellesNotions: notionsIntro.size,
    cartesMaitriseesFinAnnee: recall.filter((R) => R >= 0.9).length,
    notionsSolidesFinAnnee: [...sizes].filter(([nn, sz]) => (solid.get(nn) ?? 0) * 2 >= sz).length,
    tauxReussiteRevisions: +(reviewsOfKnown.filter((e) => e.rating !== 'again').length / Math.max(1, reviewsOfKnown.length)).toFixed(3),
    echecApresDecision: Object.fromEntries(Object.entries(accel).map(([L, x]) => [L, { decisions: x.n, tauxEchec: x.n ? +(x.failed / x.n).toFixed(3) : null }])),
    suspensions,
    reactivations,
    joursSuspendus: daysSuspended,
    retardParMatiere: backlogBySubject.map((xs, s) => ({
      matiere: s,
      cartesEnRetardMoyen: +avg(xs).toFixed(1),
      cartesEnRetardMax: Math.max(...xs),
      cartesEnRetardFin: xs.at(-1),
      joursConsecutifsAvecRetardMax: longestBacklog[s],
      retardMoyenALaRevisionJours: +avg(lateness[s]!).toFixed(2),
      retardMaxALaRevisionJours: lateness[s]!.length ? Math.max(...lateness[s]!) : 0,
    })),
  };
}

describe.skipIf(!RUN)('simulations comparatives d’un an (lot A corrigé)', () => {
  const only = process.env.SIM_ONLY;
  const onlyProfile = process.env.SIM_PROFILE;
  const out = process.env.SIM_OUT ?? '/tmp/sim-lotA-compare.jsonl';
  for (const sc of SCENARIOS.filter((x) => !only || x.name.startsWith(only)))
    for (const p of PROFILES.filter((x) => !onlyProfile || x.name === onlyProfile))
      it(`${sc.name}, ${p.name}`, async () => {
        for (const v of await versions()) {
          const t = Date.now();
          const res = await simulate(v, sc, p, 20261207);
          appendFileSync(out, JSON.stringify({ ...res, dureeSecondes: Math.round((Date.now() - t) / 1000) }) + '\n');
          expect(res.joursActifs).toBeGreaterThan(0);
        }
      });
});
