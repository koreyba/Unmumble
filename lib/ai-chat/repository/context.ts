import type { createVocabularyPracticeReader } from "../../vocabulary/practice-reader.ts";

export type RepositoryContext = {
  db: D1Database;
  replySlotId?: string;
  createId: (kind: "chat" | "target" | "message" | "attempt") => string;
  now: () => string;
  practiceReader: ReturnType<typeof createVocabularyPracticeReader>;
};

export type RepositoryOptions = Partial<Omit<RepositoryContext, "db">>;
