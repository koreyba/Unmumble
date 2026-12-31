import assert from "node:assert/strict";
import test from "node:test";
import { singleMigration, tableNames, indexColumns } from "./helpers/migration-checks.mjs";
import { migratedSqlite } from "./helpers/sqlite-d1.mjs";

test("0021 adds durable vocabulary write proposals without rewriting prior migrations", (t) => {
  const { sql } = singleMigration("0021");
  for (const statement of sql.split("--> statement-breakpoint").map((part) => part.trim()).filter(Boolean)) {
    assert.match(statement, /^CREATE (?:TABLE|(?:UNIQUE )?INDEX)\b/i);
  }

  const db = migratedSqlite(t, { through: 21 });
  assert.ok(tableNames(db).includes("ai_chat_vocabulary_write_proposals"));
  assert.deepEqual(
    indexColumns(db, "ai_chat_vocabulary_write_proposals")
      .get("idx_ai_chat_write_proposals_message_operation_target"),
    { columns: ["user_message_id", "operation", "target_key"], unique: true },
  );
});

test("0022 adds bounded terminal telemetry to assistant attempts", (t) => {
  const { sql } = singleMigration("0022");
  assert.match(sql.trim(), /^ALTER TABLE ai_chat_assistant_attempts ADD COLUMN terminal_json\b/iu);

  const db = migratedSqlite(t);

  const terminalColumn = db.prepare("PRAGMA table_info('ai_chat_assistant_attempts')")
    .all()
    .find((column) => column.name === "terminal_json");
  assert.ok(terminalColumn);
  assert.equal(terminalColumn.notnull, 0);
  const createSql = db.prepare(`
    SELECT sql FROM sqlite_master
    WHERE type = 'table' AND name = 'ai_chat_assistant_attempts'
  `).get().sql;
  assert.match(createSql, /json_valid\(terminal_json\)/iu);
  assert.match(createSql, /length\(terminal_json\) <= 2048/iu);
});

test("0023 scopes proposal idempotency to one immutable origin attempt", (t) => {
  const { sql } = singleMigration("0023");
  assert.match(sql, /DROP INDEX `idx_ai_chat_write_proposals_message_operation_target`/u);
  assert.match(sql, /CREATE UNIQUE INDEX `idx_ai_chat_write_proposals_attempt_operation_target`/u);

  const db = migratedSqlite(t);

  const indexes = indexColumns(db, "ai_chat_vocabulary_write_proposals");
  assert.equal(indexes.has("idx_ai_chat_write_proposals_message_operation_target"), false);
  assert.deepEqual(indexes.get("idx_ai_chat_write_proposals_attempt_operation_target"), {
    columns: ["origin_attempt_id", "operation", "target_key"],
    unique: true,
  });
});
