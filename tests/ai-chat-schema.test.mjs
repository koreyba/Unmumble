import assert from "node:assert/strict";
import test from "node:test";

import { getTableName } from "drizzle-orm";
import { SQLiteSyncDialect } from "drizzle-orm/sqlite-core";
import { tableConfig, columnMap, indexMap, assertRequiredColumns } from "./helpers/table-config.mjs";

function foreignKeys(config) {
  return config.foreignKeys.map((foreignKey) => {
    const reference = foreignKey.reference();
    return {
      columns: reference.columns.map((column) => column.name),
      foreignColumns: reference.foreignColumns.map((column) => column.name),
      foreignTable: getTableName(reference.foreignTable),
      onDelete: foreignKey.onDelete,
    };
  });
}

test("phrase meanings are user-owned and deduplicated per phrase", () => {
  const config = tableConfig("phraseMeanings", "phrase_meanings");
  const columns = columnMap(config);
  const indexes = indexMap(config);

  assertRequiredColumns(config, [
    "id",
    "user_id",
    "phrase_id",
    "translation",
    "normalized_translation",
    "created_at",
    "updated_at",
  ]);
  assert.equal(columns.get("id").primary, true);
  assert.ok(columns.has("context"));
  assert.deepEqual(indexes.get("idx_phrase_meanings_user_phrase_updated"), {
    columns: ["user_id", "phrase_id", "updated_at"],
    unique: false,
  });
  assert.deepEqual(indexes.get("idx_phrase_meanings_user_phrase_normalized"), {
    columns: ["user_id", "phrase_id", "normalized_translation"],
    unique: true,
  });
  assert.deepEqual(foreignKeys(config), [
    {
      columns: ["user_id"],
      foreignColumns: ["id"],
      foreignTable: "users",
      onDelete: "cascade",
    },
    {
      columns: ["phrase_id"],
      foreignColumns: ["id"],
      foreignTable: "phrases",
      onDelete: "cascade",
    },
  ]);
});

test("AI chats are directly owned by a user and ordered by recent activity", () => {
  const config = tableConfig("aiChats", "ai_chats");
  const columns = columnMap(config);
  const index = config.indexes.find(entry => entry.config.name === "idx_ai_chats_user_updated").config;
  const dialect = new SQLiteSyncDialect();

  assertRequiredColumns(config, [
    "id",
    "user_id",
    "learning_language",
    "title",
    "explanation_language",
    "created_at",
    "updated_at",
  ]);
  assert.equal(columns.get("id").primary, true);
  assert.equal(columns.get("explanation_language").default, "ru");
  assert.equal(columns.get("learning_language").default, "en");
  assert.equal(index.unique, false);
  assert.deepEqual(index.columns.map(column => column.name ?? dialect.sqlToQuery(column).sql), [
    "user_id", "learning_language", '"ai_chats"."updated_at" DESC', '"ai_chats"."id" DESC',
  ]);
  assert.deepEqual(foreignKeys(config), [{
    columns: ["user_id"],
    foreignColumns: ["id"],
    foreignTable: "users",
    onDelete: "cascade",
  }]);
});

test("practice items preserve text and selected-meaning snapshots", () => {
  const config = tableConfig("aiChatPracticeItems", "ai_chat_practice_items");
  const columns = columnMap(config);
  const indexes = indexMap(config);

  assertRequiredColumns(config, [
    "id",
    "chat_id",
    "text_snapshot",
    "meaning_mode",
    "selected_meaning_snapshot",
    "created_at",
    "updated_at",
  ]);
  assert.equal(columns.get("id").primary, true);
  assert.equal(columns.get("phrase_id").notNull, false);
  assert.equal(columns.get("selected_meaning_id").notNull, false);
  assert.deepEqual(indexes.get("idx_ai_chat_practice_items_chat_created"), {
    columns: ["chat_id", "created_at"],
    unique: false,
  });
  assert.deepEqual(foreignKeys(config), [
    {
      columns: ["chat_id"],
      foreignColumns: ["id"],
      foreignTable: "ai_chats",
      onDelete: "cascade",
    },
    {
      columns: ["phrase_id"],
      foreignColumns: ["id"],
      foreignTable: "phrases",
      onDelete: "set null",
    },
    {
      columns: ["selected_meaning_id"],
      foreignColumns: ["id"],
      foreignTable: "phrase_meanings",
      onDelete: "set null",
    },
  ]);
  assert.ok(config.checks.some((entry) => entry.name === "ai_chat_practice_items_meaning_mode_check"));
});

test("AI messages enforce sequence ordering and request idempotency", () => {
  const config = tableConfig("aiChatMessages", "ai_chat_messages");
  const columns = columnMap(config);
  const indexes = indexMap(config);

  assertRequiredColumns(config, [
    "id",
    "chat_id",
    "role",
    "sequence",
    "content",
    "status",
    "practice_context_json",
    "client_message_id",
    "created_at",
    "updated_at",
  ]);
  for (const optionalName of ["provider", "model", "usage_json", "error_code"]) {
    assert.equal(columns.get(optionalName).notNull, false, `${optionalName} must support pending messages`);
  }
  assert.deepEqual(indexes.get("idx_ai_chat_messages_chat_sequence_unique"), {
    columns: ["chat_id", "sequence"],
    unique: true,
  });
  assert.deepEqual(indexes.get("idx_ai_chat_messages_chat_client_role"), {
    columns: ["chat_id", "client_message_id", "role"],
    unique: true,
  });
  assert.deepEqual(foreignKeys(config), [{
    columns: ["chat_id"],
    foreignColumns: ["id"],
    foreignTable: "ai_chats",
    onDelete: "cascade",
  }]);
  assert.ok(config.checks.some((entry) => entry.name === "ai_chat_messages_role_check"));
  assert.ok(config.checks.some((entry) => entry.name === "ai_chat_messages_status_check"));
});

test("AI assistant attempts keep bounded terminal telemetry", () => {
  const config = tableConfig("aiChatAssistantAttempts", "ai_chat_assistant_attempts");
  const columns = columnMap(config);

  assert.ok(columns.has("terminal_json"));
  assert.equal(columns.get("terminal_json").notNull, false);
  assert.ok(config.checks.some(
    (entry) => entry.name === "ai_chat_assistant_attempts_terminal_json_check",
  ));
});

test("AI vocabulary write proposals keep immutable owner-scoped approval inputs", () => {
  const config = tableConfig(
    "aiChatVocabularyWriteProposals",
    "ai_chat_vocabulary_write_proposals",
  );
  const columns = columnMap(config);
  const indexes = indexMap(config);

  assertRequiredColumns(config, [
    "id",
    "user_id",
    "chat_id",
    "user_message_id",
    "assistant_message_id",
    "origin_attempt_id",
    "origin_tool_call_id",
    "operation",
    "target_key",
    "mutation_input_json",
    "mutation_input_sha256",
    "public_json",
    "status",
    "created_at",
    "updated_at",
  ]);
  for (const optional of ["result_json", "error_code", "receipt_id", "decided_at"]) {
    assert.equal(columns.get(optional).notNull, false, `${optional} must be nullable`);
  }
  assert.deepEqual(indexes.get("idx_ai_chat_write_proposals_attempt_operation_target"), {
    columns: ["origin_attempt_id", "operation", "target_key"],
    unique: true,
  });
  assert.equal(indexes.has("idx_ai_chat_write_proposals_message_operation_target"), false);
  assert.deepEqual(indexes.get("idx_ai_chat_write_proposals_origin_call"), {
    columns: ["origin_tool_call_id"],
    unique: true,
  });
  assert.deepEqual(indexes.get("idx_ai_chat_write_proposals_user_chat_assistant_created"), {
    columns: ["user_id", "chat_id", "assistant_message_id", "created_at"],
    unique: false,
  });
  assert.ok(config.checks.some((entry) => entry.name === "ai_chat_write_proposals_status_check"));
  assert.ok(config.checks.some((entry) => entry.name === "ai_chat_write_proposals_input_json_check"));
  assert.ok(config.checks.some((entry) => entry.name === "ai_chat_write_proposals_public_json_check"));
  assert.ok(config.checks.some((entry) => entry.name === "ai_chat_write_proposals_result_json_check"));
  assert.ok(config.checks.some((entry) => entry.name === "ai_chat_write_proposals_input_hash_check"));
});
