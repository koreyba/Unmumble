import { vocabularyCategoryFromStatus } from "./contracts.ts";
import { clampLimit, isFirstLearningState, presentPracticeSummary, type PracticeSummary } from "./fsrs-engine.ts";
import { localDayBoundsIso } from "./page-filters.ts";
import { compareDueItems, type PracticeReviewCategory } from "./review-board.ts";
import { practicedRowsQuery, unpracticedCountQuery, unpracticedRowsQuery } from "./review-queries.ts";
import { rowToState, type CandidateRow } from "./review-rows.ts";

type PracticeCandidateReason = "recent_again" | "due" | "due_learned" | "new";

type ReviewCandidate = {
  phraseId: string;
  text: string;
  sourceType: "preset" | "custom";
  category: PracticeReviewCategory;
  translation: string;
  context: string;
  reason: PracticeCandidateReason;
  practice: PracticeSummary | null;
};

function projectCandidate(
  row: CandidateRow,
  category: PracticeReviewCategory,
  reason: PracticeCandidateReason,
  practice: PracticeSummary | null,
): ReviewCandidate {
  return {
    phraseId: row.phrase_id,
    text: row.text,
    sourceType: row.source_type,
    category,
    translation: row.translation,
    context: row.context,
    reason,
    practice,
  };
}

export async function getReviewCandidates(
  db: D1Database,
  userId: string,
  options: {
    limit?: number;
    category?: PracticeReviewCategory;
    includeLearned?: boolean;
    includeNew?: boolean;
    now?: Date;
    timeZone?: string;
  } = {},
): Promise<{
  evaluatedAt: string;
  candidates: ReviewCandidate[];
  counts: { dueLearning: number; dueLearned: number; newLearning: number; newLearned?: number };
}> {
  const {
    category,
    includeLearned = false,
    includeNew = true,
    now = new Date(),
    timeZone = "UTC",
  } = options;
  const limit = clampLimit(options.limit);
  const nowIso = now.toISOString();
  const dueWindow = localDayBoundsIso(timeZone, now);
  // Never include to_learn or removed (pick) cards in review recommendations.
  const dueStatuses = category === "learning"
    ? ["learning_now"]
    : category === "learned"
      ? ["learnt", "learned"]
      : includeLearned
        ? ["learning_now", "learnt", "learned"]
        : ["learning_now"];
  const newStatuses = category === "learned" ? ["learnt", "learned"] : ["learning_now"];

  // Query 1 drives from phrase_practice_state using idx_phrase_practice_state_user_due.
  const dueQuery = practicedRowsQuery(db, userId, dueStatuses, {
    dueBefore: dueWindow.endIso,
    practicedBefore: dueWindow.startIso,
  });
  // Query 2 fetches only unpracticed cards for the eligible bucket (never unpracticed learned in mixed mode).
  const newCountQuery = unpracticedCountQuery(db, userId, newStatuses);

  const newRowsQuery = unpracticedRowsQuery(db, userId, newStatuses, "oldest", limit);

  const [dueResult, newCountResult, newRowsResult] = includeNew
    ? await db.batch([dueQuery, newCountQuery, newRowsQuery])
    : await db.batch([dueQuery, newCountQuery]);

  const dueLearning: Array<{ candidate: ReviewCandidate; phraseId: string; practice: PracticeSummary; firstLearning: boolean }> = [];
  const dueLearned: Array<{ candidate: ReviewCandidate; phraseId: string; practice: PracticeSummary; firstLearning: boolean }> = [];

  for (const row of dueResult.results as CandidateRow[]) {
    const mappedCategory = vocabularyCategoryFromStatus(row.status);
    if (mappedCategory === "to_learn") continue;
    const state = rowToState(row);
    const summary = presentPracticeSummary(state, now);
    const firstLearning = isFirstLearningState(state);
    if (mappedCategory === "learning") {
      dueLearning.push({
        candidate: projectCandidate(row, "learning", state.last_rating === "again" ? "recent_again" : "due", summary),
        phraseId: row.phrase_id,
        practice: summary,
        firstLearning,
      });
    } else {
      dueLearned.push({
        candidate: projectCandidate(row, "learned", "due_learned", summary),
        phraseId: row.phrase_id,
        practice: summary,
        firstLearning,
      });
    }
  }

  dueLearning.sort(compareDueItems);
  dueLearned.sort(compareDueItems);

  const newTotal = Number((newCountResult.results[0] as { n: number } | undefined)?.n ?? 0);
  const newCandidates: ReviewCandidate[] = includeNew && newRowsResult
    ? (newRowsResult.results as CandidateRow[]).map(row =>
      projectCandidate(row, category === "learned" ? "learned" : "learning", "new", null))
    : [];

  return {
    evaluatedAt: nowIso,
    candidates: [
      ...dueLearning.map(entry => entry.candidate),
      ...dueLearned.map(entry => entry.candidate),
      ...newCandidates,
    ].slice(0, limit),
    counts: {
      dueLearning: dueLearning.length,
      dueLearned: dueLearned.length,
      newLearning: category === "learned" ? 0 : newTotal,
      ...(category === "learned" ? { newLearned: newTotal } : {}),
    },
  };
}
