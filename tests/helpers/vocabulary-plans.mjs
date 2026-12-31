import * as mutationsModule from "../../lib/vocabulary/mutations.ts";
import { migratedSqlite, SQLiteD1Database } from "./sqlite-d1.mjs";

export function createSqliteFixture(t) {
  const sqlite = migratedSqlite(t);
  sqlite.exec(`
    CREATE TABLE mutation_receipts (
      id TEXT PRIMARY KEY NOT NULL,
      operation TEXT NOT NULL,
      target_key TEXT NOT NULL,
      result_json TEXT NOT NULL,
      args_hash TEXT NOT NULL CHECK(length(args_hash) = 64)
    );
    INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES
      ('user-a', 'a@example.com', 'A', '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z'),
      ('user-b', 'b@example.com', 'B', '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z');
  `);
  let id = 0;
  let milliseconds = Date.parse("2026-08-29T12:00:00.000Z");
  const database = new SQLiteD1Database(sqlite);
  const planner = mutationsModule.createVocabularyMutationPlanner(database, {
    createId: (kind) => `${kind}-${++id}`,
    now: () => new Date(milliseconds++).toISOString(),
  });
  return { database, planner, sqlite };
}

export async function executePlan(database, plan, receiptId) {
  const receipt = database.prepare(`
    INSERT INTO mutation_receipts (id, operation, target_key, result_json, args_hash)
    SELECT ?, ?, ?, ?, CASE
      WHEN ${plan.receiptGuard.sql} THEN ?
      ELSE ''
    END
  `).bind(
    receiptId,
    plan.operation,
    plan.targetKey,
    JSON.stringify(plan.canonicalResult),
    ...plan.receiptGuard.bindings,
    "a".repeat(64),
  );
  const results = await database.batch([...plan.statements, receipt]);
  return results.at(-1).meta.changes;
}
