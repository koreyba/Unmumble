import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { migrationNames } from "./helpers/migrations.mjs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createTraceFixture } from "./helpers/tool-trace.mjs";

import { getTableName } from "drizzle-orm";
import { getTableConfig } from "drizzle-orm/sqlite-core";

import * as schema from "../db/schema.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const migrationsDir = join(root, "drizzle");

function traceMigrationName() {
  const matches = migrationNames().filter((name) => name.startsWith("0018_"));
  assert.equal(matches.length, 1, "exactly one append-only 0018 migration is required");
  return matches[0];
}

function tableConfig(exportName, tableName) {
  const table = schema[exportName];
  assert.ok(table, `db/schema.ts must export ${exportName}`);
  assert.equal(getTableName(table), tableName);
  return getTableConfig(table);
}

function columnMap(config) {
  return new Map(config.columns.map((column) => [column.name, column]));
}

function indexMap(config) {
  return new Map(config.indexes.map((entry) => [entry.config.name, {
    columns: entry.config.columns.map((column) => column.name),
    unique: entry.config.unique,
  }]));
}

function foreignKeys(config) {
  return config.foreignKeys.map((foreignKey) => {
    const reference = foreignKey.reference();
    return {
      column: reference.columns[0].name,
      foreignTable: getTableName(reference.foreignTable),
      onDelete: foreignKey.onDelete,
    };
  }).sort((left, right) => left.column.localeCompare(right.column));
}

function assertRequiredColumns(config, names) {
  const columns = columnMap(config);
  for (const name of names) {
    assert.ok(columns.has(name), `${config.name} must contain ${name}`);
    assert.equal(columns.get(name).notNull, true, `${config.name}.${name} must be required`);
  }
}

test("trace schema models attempts, invocations, and mutation receipts separately", () => {
  const attempts = tableConfig("aiChatAssistantAttempts", "ai_chat_assistant_attempts");
  const receipts = tableConfig(
    "aiChatToolMutationReceipts",
    "ai_chat_tool_mutation_receipts",
  );
  const calls = tableConfig("aiChatToolCalls", "ai_chat_tool_calls");

  assertRequiredColumns(attempts, [
    "id", "user_id", "chat_id", "user_message_id", "assistant_message_id",
    "attempt_number", "status", "lease_expires_at", "configured_provider",
    "configured_model", "created_at", "updated_at",
  ]);
  assertRequiredColumns(receipts, [
    "id", "user_id", "chat_id", "user_message_id", "committed_by_attempt_id",
    "provider_tool_call_id", "tool_name", "operation", "target_key", "args_json",
    "args_sha256", "status", "result_json", "created_at", "completed_at",
  ]);
  assertRequiredColumns(calls, [
    "id", "user_id", "chat_id", "user_message_id", "assistant_attempt_id",
    "provider_tool_call_id", "tool_name", "args_json", "args_sha256", "status",
    "created_at",
  ]);

  assert.deepEqual(indexMap(attempts).get("idx_ai_chat_assistant_attempts_message_number"), {
    columns: ["assistant_message_id", "attempt_number"],
    unique: true,
  });
  assert.deepEqual(indexMap(attempts).get("idx_ai_chat_assistant_attempts_one_pending"), {
    columns: ["assistant_message_id"],
    unique: true,
  });
  assert.deepEqual(indexMap(attempts).get("idx_ai_chat_assistant_attempts_one_pending_chat"), {
    columns: ["chat_id"],
    unique: true,
  });
  assert.deepEqual(indexMap(receipts).get("idx_ai_chat_tool_receipts_message_operation_target"), {
    columns: ["user_message_id", "operation", "target_key"],
    unique: true,
  });
  assert.deepEqual(indexMap(calls).get("idx_ai_chat_tool_calls_attempt_provider_call"), {
    columns: ["assistant_attempt_id", "provider_tool_call_id"],
    unique: true,
  });

  assert.deepEqual(foreignKeys(attempts), [
    { column: "assistant_message_id", foreignTable: "ai_chat_messages", onDelete: "cascade" },
    { column: "chat_id", foreignTable: "ai_chats", onDelete: "cascade" },
    { column: "user_id", foreignTable: "users", onDelete: "cascade" },
    { column: "user_message_id", foreignTable: "ai_chat_messages", onDelete: "cascade" },
  ]);
  assert.equal(foreignKeys(receipts).every((foreignKey) => foreignKey.onDelete === "cascade"), true);
  assert.equal(foreignKeys(calls).every((foreignKey) => foreignKey.onDelete === "cascade"), true);

  for (const [config, checkNames] of [
    [attempts, [
      "ai_chat_assistant_attempts_number_check",
      "ai_chat_assistant_attempts_status_check",
      "ai_chat_assistant_attempts_usage_json_check",
    ]],
    [receipts, [
      "ai_chat_tool_receipts_status_check",
      "ai_chat_tool_receipts_args_json_check",
      "ai_chat_tool_receipts_result_json_check",
      "ai_chat_tool_receipts_args_hash_check",
    ]],
    [calls, [
      "ai_chat_tool_calls_status_check",
      "ai_chat_tool_calls_args_json_check",
      "ai_chat_tool_calls_result_json_check",
      "ai_chat_tool_calls_args_hash_check",
    ]],
  ]) {
    const names = new Set(config.checks.map((entry) => entry.name));
    for (const name of checkNames) assert.ok(names.has(name), `${config.name} must enforce ${name}`);
  }
});

test("0018 is append-only and creates the durable trace ledger", (t) => {
  const name = traceMigrationName();
  const sql = readFileSync(join(migrationsDir, name), "utf8");
  for (const statement of sql.split("--> statement-breakpoint").map((part) => part.trim()).filter(Boolean)) {
    assert.match(statement, /^CREATE (?:TABLE|(?:UNIQUE )?INDEX)\b/iu);
  }
  assert.match(sql, /idx_ai_chat_assistant_attempts_one_pending[\s\S]+WHERE[\s\S]+status[^;]+pending/iu);

  const database = createTraceFixture(t);
  const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all().map((row) => row.name);
  for (const table of [
    "ai_chat_assistant_attempts",
    "ai_chat_tool_calls",
    "ai_chat_tool_mutation_receipts",
  ]) {
    assert.ok(tables.includes(table), `${name} must create ${table}`);
  }
});
