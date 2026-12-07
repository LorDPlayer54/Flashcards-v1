// LOT A (décembre 2026) : simulation d'un an avec le CODE DE PRODUCTION (planDay, applyRevision, applyFreeTest).
// Lancement : SIM=1 npx vitest run src/audit/lotA.sim.test.ts --testTimeout=900000
// Non exécutée par `npm test`. Résultats écrits dans le dossier temporaire du système (sim-lotA.json).
//
// Ce qui est simulé : temps du jour tenu (1 minute par passage, reprises comprises, chaque reprise retirant une carte
// non vue, émulation simplifiée de tests/session.ts fitToToday), ordre de remplissage, minimum quotidien et sa
// suspension en gros rattrapage, révisions anticipées, tests libres sur cartes jamais révisées. Sert au réglage du
// minimum quotidien. Comparaison complète 1.2.0 / 1.3 avec le stockage réel : lotA.compare.sim.test.ts.
// Modèle de mémoire : HYPOTHÈSE, identique aux simulations de l'audit (rappel 0,9^(t/S), stabilité qui croît à chaque
// réussite, facilité propre à chaque carte). Les valeurs absolues dépendent de ce modèle ; seules les comparaisons
// entre variantes sont à lire.
import { writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CardMeta } from '../domain/types';
import { MIN_NEW_PER_DAY, planDay } from '../review/queue';
import { addDays, applyFreeTest, applyRating, applyRevision, type Rating, type ReviewState } from '../review/schedule';

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Variant {
  name: string;
  minutes: number;
  bigBacklogFactor: number;
  /** Tests libres intensifs le premier mois (30 cartes jamais vues par jour) et règle appliquée */
  freeTests?: 'v13' | 'v12';
  irregular?: boolean;
  /** Bibliothèque (nombre de cartes) */
  library?: number;
}

const DAYS = 365;
const START = '2027-01-05';

function simulate(v: Variant, seed: number) {
  const r = rng(seed);
  const size = v.library ?? 3000;
  const metas: CardMeta[] = [];
  const notionOf: number[] = [];
  let n = 0;
  while (metas.length < size) {
    const k = 4 + Math.floor(r() * 13);
    for (let j = 0; j < k && metas.length < size; j++) {
      metas.push({ cardId: `c${metas.length}`, collectionId: 'col', matiere: `M${n % 4}`, theme: 'T', notion: `N${n}`, formatQuestion: 'open', sourceRow: metas.length } as CardMeta);
      notionOf.push(n);
    }
    n++;
  }
  const idx = new Map(metas.map((m, i) => [m.cardId, i]));
  const facility = metas.map(() => 0.7 + 0.6 * r());
  const states = new Map<string, ReviewState>();
  const mem = new Map<string, { S: number; last: number }>();
  const firstView = (i: number, k: number): Rating => {
    const x = r();
    const rating: Rating = x < 0.2 ? 'again' : x < 0.3 ? 'hard' : x < 0.9 ? 'good' : 'easy';
    mem.set(metas[i]!.cardId, { S: { again: 1, hard: 2, good: 4, easy: 8 }[rating] * facility[i]!, last: k });
    return rating;
  };
  const recall = (id: string, k: number): Rating => {
    const m = mem.get(id)!;
    const R = Math.pow(0.9, (k - m.last) / m.S);
    m.last = k;
    if (r() >= R) {
      m.S = Math.max(1, m.S * 0.3);
      return 'again';
    }
    const x = r();
    const [ph, pe] = R < 0.8 ? [0.35, 0.05] : R < 0.9 ? [0.2, 0.1] : [0.1, 0.25];
    const rating: Rating = x < ph ? 'hard' : x < ph + pe ? 'easy' : 'good';
    m.S = m.S * (1 + facility[idx.get(id)!]! * { hard: 0.5, good: 1, easy: 1.5 }[rating as 'hard' | 'good' | 'easy'] * 1.2 * Math.exp(2 * (1 - R)));
    return rating;
  };

  const minutes: number[] = [];
  const deferred: number[] = [];
  let reviews = 0;
  let successes = 0;
  let introduced = 0;
  let noNewDays = 0;
  let earlyCards = 0;
  const lastFree = new Map<string, Rating>(); // dernière réponse de test libre d'une carte sans état (règle v1.3)
  let freeCursor = Math.floor(size / 2); // les tests libres portent sur des notions plus avancées du programme

  for (let k = 0; k < DAYS; k++) {
    const today = addDays(START, k);
    if (v.irregular && (k % 7 === 5 || k % 7 === 6 || (k >= 180 && k < 190))) {
      minutes.push(-1);
      deferred.push(0);
      continue;
    }
    const freeFailed = new Set([...lastFree].filter(([id, rt]) => !states.has(id) && (rt === 'again' || rt === 'hard')).map(([id]) => id));
    const plan = planDay(metas, states, today, { dailyMinutes: v.minutes, remaining: v.minutes, newToday: 0, freeFailed }, { bigBacklogFactor: v.bigBacklogFactor });
    deferred.push(plan.dueDeferred);
    // Déroulement : reprises dans le temps du jour, comme tests/session.ts (fitRepeat)
    const queue = plan.queue.slice();
    const protect = new Set(plan.protect);
    let repeats = 0;
    let newToday = 0;
    for (let pos = 0; pos < queue.length; pos++) {
      const id = queue[pos]!;
      const i = idx.get(id)!;
      const prev = states.get(id);
      let rating: Rating;
      if (prev) {
        rating = recall(id, k);
        reviews++;
        if (rating !== 'again') successes++;
      } else {
        rating = firstView(i, k);
        introduced++;
        newToday++;
      }
      if (prev && plan.early.includes(id)) earlyCards++;
      states.set(id, applyRevision(prev, id, rating, today, `${today}T09:00:00Z`));
      if (rating === 'again') {
        if (repeats < plan.slack) repeats++;
        else {
          let j = -1;
          for (let x = queue.length - 1; x > pos; x--)
            if (!protect.has(queue[x]!)) {
              j = x;
              break;
            }
          if (j < 0 && queue.length - 1 > pos) j = queue.length - 1;
          if (j >= 0) {
            queue.splice(j, 1);
            repeats++;
          }
        }
      }
    }
    if (newToday === 0) noNewDays++;
    minutes.push(queue.length + repeats);
    // Tests libres intensifs le premier mois : 30 cartes jamais vues par jour, en plus du temps du jour
    if (v.freeTests && k < 30) {
      for (let t = 0; t < 30 && freeCursor < size; t++, freeCursor++) {
        const id = metas[freeCursor]!.cardId;
        if (states.has(id)) continue;
        const rating = firstView(freeCursor, k);
        if (v.freeTests === 'v13') {
          lastFree.set(id, rating);
          if (applyFreeTest(undefined, id, rating === 'again' || rating === 'hard' ? { kind: 'open', rating } : { kind: 'open', rating }, today, 'x')) throw new Error('état créé');
        } else {
          // Règle de la 1.2 : la carte entre aussitôt dans le programme (J+1 en cas d'échec, J+3 en cas de réussite)
          const success = rating === 'good' || rating === 'easy';
          states.set(id, success ? { ...applyRating(undefined, id, 'good', today, 'x'), lastRating: rating } : applyRating(undefined, id, rating, today, 'x'));
        }
      }
    }
  }
  const R = metas.map((m) => {
    const x = mem.get(m.cardId);
    return x ? Math.pow(0.9, (DAYS - x.last) / x.S) : 0;
  });
  const sizes = new Map<number, number>();
  const known = new Map<number, number>();
  notionOf.forEach((nn, i) => {
    sizes.set(nn, (sizes.get(nn) ?? 0) + 1);
    if (R[i]! >= 0.9) known.set(nn, (known.get(nn) ?? 0) + 1);
  });
  let solid = 0;
  for (const [nn, sz] of sizes) if ((known.get(nn) ?? 0) * 2 >= sz) solid++;
  const active = minutes.filter((x) => x >= 0);
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  return {
    minutesMoy: avg(active),
    minutesMin: Math.min(...active),
    minutesMax: Math.max(...active),
    joursAuDessus: active.filter((x) => x > v.minutes).length,
    joursEnDessous: active.filter((x) => x < v.minutes).length,
    nouvellesParJour: introduced / active.length,
    joursSansNouvelle: noNewDays,
    revisionsAnticipees: earlyCards,
    cartesSues: R.reduce((a, b) => a + b, 0),
    notionsSolides: solid,
    reussite: successes / Math.max(1, reviews),
    retardApresCoupure: v.irregular ? deferred[190]! : 0,
    joursPourResorber: v.irregular ? deferred.slice(190).findIndex((x, j) => x === 0 && minutes[190 + j]! >= 0) : 0,
  };
}

const VARIANTS: Variant[] = [
  { name: '45 min, suspension au-delà de 2 × le temps', minutes: 45, bigBacklogFactor: 2 },
  { name: '20 min, suspension au-delà de 2 × le temps', minutes: 20, bigBacklogFactor: 2 },
  { name: '20 min, suspension au-delà de 3 × le temps', minutes: 20, bigBacklogFactor: 3 },
  { name: '20 min, minimum jamais suspendu', minutes: 20, bigBacklogFactor: Number.POSITIVE_INFINITY },
  { name: '45 min, minimum jamais suspendu', minutes: 45, bigBacklogFactor: Number.POSITIVE_INFINITY },
  { name: '90 min, suspension 2 ×', minutes: 90, bigBacklogFactor: 2 },
  { name: '45 min, week-ends libres et coupure de 10 jours, 2 ×', minutes: 45, bigBacklogFactor: 2, irregular: true },
  { name: '45 min, week-ends libres et coupure de 10 jours, jamais suspendu', minutes: 45, bigBacklogFactor: Number.POSITIVE_INFINITY, irregular: true },
  { name: '45 min, tests libres intensifs, règle 1.3', minutes: 45, bigBacklogFactor: 2, freeTests: 'v13' },
  { name: '45 min, tests libres intensifs, règle 1.2', minutes: 45, bigBacklogFactor: 2, freeTests: 'v12' },
  { name: '45 min, petit programme (300 cartes)', minutes: 45, bigBacklogFactor: 2, library: 300 },
];

describe.skipIf(process.env.SIM !== '1')('Simulation du lot A (code de production, 8 tirages)', () => {
  it('compare les variantes', () => {
    const seeds = [1, 2, 3, 4, 5, 6, 7, 8];
    const out = VARIANTS.map((v) => {
      const runs = seeds.map((s) => simulate(v, s));
      const row: Record<string, string | number> = { variante: v.name };
      for (const k of Object.keys(runs[0]!) as (keyof (typeof runs)[0])[]) row[k] = +(runs.reduce((a, x) => a + Number(x[k]), 0) / runs.length).toFixed(2);
      return row;
    });
    writeFileSync(join(tmpdir(), 'sim-lotA.json'), JSON.stringify(out, null, 2));
    expect(out).toHaveLength(VARIANTS.length);
    expect(MIN_NEW_PER_DAY).toBe(3);
  });
});
