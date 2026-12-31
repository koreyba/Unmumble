import { vocabularyCategoryFromStatus } from "./contracts.ts";
import { clampLimit, isFirstLearningState, presentPracticeSummary, type PracticeSummary } from "./fsrs-engine.ts";
import { localDayBoundsIso } from "./page-filters.ts";
import { compareDueItems, type PracticeReviewCategory } from "./review-board.ts";
import { practicedRowsQuery, unpracticedCountQuery, unpracticedRowsQuery } from "./review-queries.ts";
import { unpackSchedule, type ScheduledRow, type QueueCard } from "./review-rows.ts";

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
  row: QueueCard,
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

type RankedCard = {
  row: QueueCard;
  phraseId: string;
  category: PracticeReviewCategory;
  practice: PracticeSummary;
  firstLearning: boolean;
};

function compare(a: RankedCard, b: RankedCard) {
  if (a.category !== b.category) return a.category === "learning" ? -1 : 1;
  return compareDueItems(a, b);
}

// At most 20 ranked items. Keep the existing comparator and insert after
// ties. A SQL LIMIT here would lose high-priority cards later in the scan.
function keepBest(best: RankedCard[], item: RankedCard, limit: number) {
  if (best.length === limit && compare(item, best[limit - 1]) >= 0) return;
  let index = best.length;
  while (index && compare(item, best[index - 1]) < 0) index--;
  best.splice(index, 0, item);
  if (best.length > limit) best.pop();
}

function asCandidate({ row, category, practice }: RankedCard) {
  const reason = category === "learned" ? "due_learned" : practice.lastRating === "again" ? "recent_again" : "due";
  return projectCandidate(row, category, reason, practice);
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

  const newRowsQuery = unpracticedRowsQuery(db, userId, newStatuses, limit);

  const [dueResult, newCountResult, newRowsResult] = includeNew
    ? await db.batch([dueQuery, newCountQuery, newRowsQuery])
    : await db.batch([dueQuery, newCountQuery]);

  const best: RankedCard[] = [];
  let dueLearning = 0;
  let dueLearned = 0;
  for (const row of dueResult.results as ScheduledRow[]) {
    const mappedCategory = vocabularyCategoryFromStatus(row.status);
    if (mappedCategory === "to_learn") continue;
    if (mappedCategory === "learning") dueLearning++;
    else dueLearned++;
    const state = unpackSchedule(row);
    keepBest(best, {
      row, category: mappedCategory, phraseId: row.phrase_id,
      practice: presentPracticeSummary(state, now),
      firstLearning: isFirstLearningState(state),
    }, limit);
  }

  const newTotal = Number((newCountResult.results[0] as { n: number } | undefined)?.n ?? 0);
  const newCandidates: ReviewCandidate[] = includeNew && newRowsResult
    ? (newRowsResult.results as QueueCard[]).map(row =>
      projectCandidate(row, category === "learned" ? "learned" : "learning", "new", null))
    : [];

  return {
    evaluatedAt: nowIso,
    candidates: [
      ...best.map(asCandidate),
      ...newCandidates,
    ].slice(0, limit),
    counts: {
      dueLearning,
      dueLearned,
      newLearning: category === "learned" ? 0 : newTotal,
      ...(category === "learned" ? { newLearned: newTotal } : {}),
    },
  };
}
