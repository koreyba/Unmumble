import assert from "node:assert/strict";
import test from "node:test";
import { singleMigration } from "./helpers/migration-checks.mjs";
import { migratedSqlite } from "./helpers/sqlite-d1.mjs";

test("an append-only migration creates durable feedback storage", (t) => {
  const { sql } = singleMigration("0025");
  for (const statement of sql.split("--> statement-breakpoint").map((part) => part.trim()).filter(Boolean)) {
    assert.match(statement, /^CREATE (?:TABLE|INDEX)\b/i);
  }

  const db = migratedSqlite(t);

  const columns = db.prepare("PRAGMA table_info('feedback_submissions')").all();
  assert.deepEqual(columns.map((column) => column.name), [
    "id",
    "category",
    "message",
    "page_url",
    "user_agent",
    "telegram_status",
    "created_at",
    "telegram_delivered_at",
  ]);
  assert.deepEqual(
    db.prepare("PRAGMA index_info('idx_feedback_created')").all().map((column) => column.name),
    ["created_at"],
  );
});
