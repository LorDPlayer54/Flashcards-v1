// Outil de test (v1.3) : aperçu d'une séance tel que les écrans le calculent (états, temps du jour, historique du
// jour, réponses de test libre), pour comparer avec la séance créée par startReviewSession.
import type { CardMeta } from '../domain/types';
import { planDay, type ReviewPlan } from '../review/queue';
import type { DB } from '../storage/db';
import * as repo from '../storage/repo';
import { ensureDailyMinutes } from './studyAll';

export async function previewPlan(db: DB, scoped: readonly CardMeta[], today: string): Promise<ReviewPlan> {
  const states = await repo.loadReviewStates(db);
  const minutes = await ensureDailyMinutes(db);
  return planDay(scoped, states, today, await repo.loadDayContext(db, today, minutes, states));
}
