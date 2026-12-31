import { vocabularyCategoryFromStatus, type VocabularyCategory, type VocabularyStatus } from "./contracts.ts";
import {
  compareBinary,
  isFirstLearningState,
  isProblematicPractice,
  presentPracticeSummary,
  previewNextReviewDays,
  type PracticeRating,
  type ReviewState,
  type PracticeSummary,
} from "./fsrs-engine.ts";

const PRACTICE_DEBOUNCE_MS = 20 * 60 * 1000;

export type PracticeReviewCategory = Exclude<VocabularyCategory, "to_learn">;

export type ReviewBoardItem = {
  phraseId: string;
  text: string;
  sourceType: "preset" | "custom";
  category: PracticeReviewCategory;
  translation: string;
  context: string;
  problematic: boolean;
  nextDays?: Record<PracticeRating, number>;
  practice: PracticeSummary;
};

/** A saved Learning Now card with no practice yet, so it is not in the review schedule. */
export type ReviewNewItem = Omit<ReviewBoardItem, "practice"> & { practice: null };

export type ReviewBoard = {
  evaluatedAt: string;
  autoMoveToLearned: boolean;
  dueToday: ReviewBoardItem[];
  problematic: ReviewBoardItem[];
  upcoming: ReviewBoardItem[];
  unpracticed: ReviewNewItem[];
  /** Sample cards a guest sees before reviewing their own words. Their `translation` is a message id. */
  exampleIds?: string[];
};

/** A saved card before its schedule is worked out, whether it comes from D1 or from the browser. */
export type ReviewCard = Pick<ReviewBoardItem, "phraseId" | "text" | "sourceType" | "translation" | "context"> & {
  status: VocabularyStatus;
};

/** Treats slight backward clock skew as the same session rather than crashing FSRS. */
export function isSamePracticeSession(lastPracticedAt: string, now: Date): boolean {
  const lastMs = Date.parse(lastPracticedAt);
  const nowMs = now.getTime();
  return Number.isFinite(lastMs) && (nowMs < lastMs || nowMs - lastMs < PRACTICE_DEBOUNCE_MS);
}

export function compareDueItems(
  a: { phraseId: string; practice: PracticeSummary | null; firstLearning: boolean },
  b: { phraseId: string; practice: PracticeSummary | null; firstLearning: boolean },
): number {
  // Prioritize Day-1 follow-ups first without misreporting their retrievability as 0.
  const fa = a.firstLearning ? 0 : 1;
  const fb = b.firstLearning ? 0 : 1;
  if (fa !== fb) return fa - fb;
  const ra = a.practice!.retrievability;
  const rb = b.practice!.retrievability;
  if (ra !== rb) return ra - rb;
  const aa = a.practice!.lastRating === "again" ? 0 : 1;
  const ab = b.practice!.lastRating === "again" ? 0 : 1;
  return (aa - ab)
    || compareBinary(a.practice!.nextReviewAt, b.practice!.nextReviewAt)
    || compareBinary(a.phraseId, b.phraseId);
}

// Exclude cards already practiced today so 25h/26h DST fall-back days do not keep rated cards in Review today.
export function isDueToday(state: ReviewState, today: { startIso: string; endIso: string }): boolean {
  return state.next_review_at < today.endIso && state.last_practiced_at < today.startIso;
}

/** Sorts saved cards into the Review sections. `unpracticed` keeps the order it is given in. */
export function buildReviewBoard({ practiced, unpracticed, autoMoveToLearned, now, today, deferPreviews }: {
  practiced: ReadonlyArray<{ card: ReviewCard; state: ReviewState }>;
  unpracticed: readonly ReviewCard[];
  autoMoveToLearned: boolean;
  now: Date;
  today: { startIso: string; endIso: string };
  deferPreviews?: boolean;
}): ReviewBoard {
  const dueTodayEntries: Array<{ item: ReviewBoardItem; phraseId: string; practice: PracticeSummary; firstLearning: boolean }> = [];
  const problematic: ReviewBoardItem[] = [];
  const upcoming: ReviewBoardItem[] = [];

  // Every first learning card is previewed from the same fresh FSRS state.
  // Cache only within this board and give each caller its own values.
  let initialDays: ReviewBoardItem["nextDays"];
  function preview(state: ReviewState, firstLearning: boolean) {
    if (!firstLearning) return previewNextReviewDays(state, now);
    if (isSamePracticeSession(state.last_practiced_at, now)) return { again: 1, hard: 1, good: 1, easy: 1 };
    initialDays ??= previewNextReviewDays(state, now);
    return { ...initialDays };
  }

  for (const { card: { status, ...card }, state } of practiced) {
    const category = vocabularyCategoryFromStatus(status);
    if (category === "to_learn") continue;
    const practice = presentPracticeSummary(state, now);
    const isProblematic = isProblematicPractice(state);
    const firstLearning = isFirstLearningState(state);
    const item: ReviewBoardItem = {
      ...card,
      category,
      problematic: isProblematic,
      nextDays: deferPreviews ? undefined : preview(state, firstLearning),
      practice,
    };
    if (deferPreviews) {
      // All four buttons share one projection, calculated on reveal in the browser.
      let days: ReviewBoardItem["nextDays"];
      Object.defineProperty(item, "nextDays", {
        enumerable: true,
        get: () => days ??= preview(state, firstLearning),
      });
    }
    if (isDueToday(state, today)) {
      dueTodayEntries.push({ item, phraseId: card.phraseId, practice, firstLearning });
    } else if (isProblematic) {
      problematic.push(item);
    } else {
      upcoming.push(item);
    }
  }

  dueTodayEntries.sort(compareDueItems);
  problematic.sort((a, b) =>
    (b.practice.ratings.again - a.practice.ratings.again)
    || (b.practice.ratings.hard - a.practice.ratings.hard)
    || (a.practice.retrievability - b.practice.retrievability)
    || compareBinary(a.phraseId, b.phraseId));
  upcoming.sort((a, b) =>
    compareBinary(a.practice.nextReviewAt, b.practice.nextReviewAt)
    || compareBinary(a.phraseId, b.phraseId));

  return {
    evaluatedAt: now.toISOString(),
    autoMoveToLearned,
    dueToday: dueTodayEntries.map(entry => entry.item),
    problematic,
    upcoming,
    unpracticed: unpracticed.flatMap(({ status, ...card }): ReviewNewItem[] => {
      const category = vocabularyCategoryFromStatus(status);
      return category === "to_learn" ? [] : [{ ...card, category, problematic: false, practice: null }];
    }),
  };
}
