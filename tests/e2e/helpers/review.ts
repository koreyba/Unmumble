export const reviewEvaluatedAt = "2026-12-22T12:00:00.000Z";

export const defaultDueItem = {
  phraseId: "p-due",
  text: "run into",
  sourceType: "custom",
  category: "learning",
  translation: "случайно встретить",
  context: "I ran into Alex yesterday.",
  problematic: true,
  nextDays: { again: 1, hard: 2, good: 3, easy: 4 },
  practice: {
    practiceCount: 3,
    successCount: 1,
    failureCount: 2,
    ratings: { again: 2, hard: 0, good: 1, easy: 0 },
    lastRating: "again",
    lastErrorContext: "confused with run across",
    lastPracticedAt: "2026-12-20T12:00:00.000Z",
    nextReviewAt: "2026-12-21T12:00:00.000Z",
    retrievability: 0.72,
  },
};

export type ReviewBoardFixtureItem = Omit<typeof defaultDueItem, "nextDays"> & {
  nextDays?: (typeof defaultDueItem)["nextDays"];
};

const defaultProblematicItem: ReviewBoardFixtureItem = {
  phraseId: "p-prob",
  text: "put off",
  sourceType: "custom",
  category: "learning",
  translation: "откладывать",
  context: "Don't put it off.",
  problematic: true,
  practice: {
    practiceCount: 2,
    successCount: 1,
    failureCount: 1,
    ratings: { again: 1, hard: 1, good: 0, easy: 0 },
    lastRating: "hard",
    lastErrorContext: "forgot preposition",
    lastPracticedAt: "2026-12-22T10:00:00.000Z",
    nextReviewAt: "2026-12-25T10:00:00.000Z",
    retrievability: 0.98,
  },
};

const defaultUpcomingItem: ReviewBoardFixtureItem = {
  phraseId: "p-up",
  text: "figure out",
  sourceType: "custom",
  category: "learning",
  translation: "разобраться",
  context: "",
  problematic: false,
  practice: {
    practiceCount: 2,
    successCount: 2,
    failureCount: 0,
    ratings: { again: 0, hard: 0, good: 1, easy: 1 },
    lastRating: "easy",
    lastErrorContext: "",
    lastPracticedAt: "2026-12-22T09:00:00.000Z",
    nextReviewAt: "2026-12-30T09:00:00.000Z",
    retrievability: 0.99,
  },
};

export const defaultNewItem = {
  phraseId: "p-new",
  text: "call it a day",
  sourceType: "custom",
  category: "learning",
  translation: "закончить на сегодня",
  context: "Let's call it a day.",
  problematic: false,
  practice: null,
};

export function makeReviewBoard(overrides?: Partial<{
  dueToday: ReviewBoardFixtureItem[];
  problematic: ReviewBoardFixtureItem[];
  upcoming: ReviewBoardFixtureItem[];
  unpracticed: (typeof defaultNewItem)[];
  autoMoveToLearned: boolean;
}>) {
  return {
    evaluatedAt: reviewEvaluatedAt,
    autoMoveToLearned: overrides?.autoMoveToLearned ?? false,
    unpracticed: overrides?.unpracticed ?? [],
    dueToday: overrides?.dueToday ?? [defaultDueItem],
    problematic: overrides?.problematic ?? [defaultProblematicItem],
    upcoming: overrides?.upcoming ?? [defaultUpcomingItem],
  };
}
