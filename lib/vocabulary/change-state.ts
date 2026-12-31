import type { ChangeVocabularyStatePlan, VocabularyMutationReceiptGuard } from "./mutations.ts";

// D1 commits a batch even when a statement matches zero rows. SQLite RAISE is
// trigger-only, so use the existing NOT NULL constraint as a transaction assertion.
// A passing guard inserts nothing. A failed guard aborts the entire D1 batch.
function assertState(db: D1Database, guard: VocabularyMutationReceiptGuard) {
  return db.prepare(`
    INSERT OR ABORT INTO phrase_progress (user_id, phrase_id, created_at, updated_at)
    SELECT NULL, '', '', '' WHERE NOT (${guard.sql})
  `).bind(...guard.bindings);
}

export async function executeStateChange(db: D1Database, plan: ChangeVocabularyStatePlan) {
  try {
    await db.batch([
      assertState(db, plan.conflictGuard),
      ...plan.statements,
      assertState(db, plan.receiptGuard),
    ]);
    return true;
  } catch (error) {
    // The state changes themselves never assign a user_id.
    if (error instanceof Error && /NOT NULL constraint failed: phrase_progress\.user_id\b/u.test(error.message)) {
      return false;
    }
    throw error;
  }
}
