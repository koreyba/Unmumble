import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { applyMigrations } from "./helpers/migrations.mjs";

function seed(db, id) {
  // One complete thread per account with a vocabulary target, a tool call and a saved video.
  const insert = (table, values) => {
    const keys = Object.keys(values);
    db.prepare(`INSERT INTO ${table} (${keys}) VALUES (${keys.map(() => "?")})`).run(...Object.values(values));
  };
  const row = { id, created_at: "2026-01-01", updated_at: "2026-01-01" };
  insert("users", row);
  insert("phrases", { ...row, owner_id: id, text: id, pattern: "", source_type: "custom" });
  insert("phrase_meanings", { ...row, user_id: id, phrase_id: id, translation: "one", normalized_translation: "one" });
  insert("phrase_examples", {
    id, user_id: id, phrase_id: id, provider: "youglish", external_id: id, query: id, created_at: row.created_at,
  });
  insert("saved_videos", { ...row, user_id: id, youtube_video_id: id, origin_phrase_id: id });
  insert("ai_chats", { ...row, user_id: id });
  insert("ai_chat_practice_items", {
    ...row, chat_id: id, phrase_id: id, text_snapshot: id, meaning_mode: "selected", selected_meaning_id: id,
  });
  const messages = { ...row, chat_id: id, client_message_id: id, status: "complete" };
  insert("ai_chat_messages", { ...messages, id: id + "-user", role: "user", sequence: 1 });
  insert("ai_chat_messages", { ...messages, id: id + "-answer", role: "assistant", sequence: 2 });
  const attempt = { ...row, user_id: id, chat_id: id, user_message_id: id + "-user" };
  insert("ai_chat_assistant_attempts", {
    ...attempt, assistant_message_id: id + "-answer", attempt_number: 1, status: "complete", lease_expires_at: row.created_at,
  });
  insert("ai_chat_tool_calls", {
    id, created_at: row.created_at, user_id: id, chat_id: id, user_message_id: id + "-user",
    assistant_attempt_id: id, provider_tool_call_id: "call", tool_name: "get_phrase",
    args_json: "{}", args_sha256: "0".repeat(64), status: "succeeded",
  });
}

function upgraded(t) {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  applyMigrations(db, { through: 44 });
  seed(db, "a");
  seed(db, "b");
  applyMigrations(db, { after: 44 });
  return db;
}

test("deleting cards and chat rows seeks the dependent keys on active tables", t => {
  const db = upgraded(t);
  const scans = [];
  for (const table of ["phrases", "phrase_meanings", "ai_chats", "ai_chat_messages"]) {
    const plan = db.prepare(`EXPLAIN QUERY PLAN DELETE FROM ${table} WHERE id = ?`).all("a");
    for (const { detail } of plan) {
      // Legacy proposals and receipts are no longer written in the active tool path.
      if (/^SCAN (phrase_meanings|phrase_examples|saved_videos|ai_chat_practice_items|ai_chat_assistant_attempts|ai_chat_tool_calls)\b/.test(detail)) {
        scans.push({ table, detail });
      }
    }
  }
  assert.deepEqual(scans, []);
});

test("upgrading populated tables keeps cascades, snapshots and other accounts intact", t => {
  const db = upgraded(t);
  const row = (table, id) => db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id);
  const tables = [
    "users", "phrases", "phrase_meanings", "phrase_examples", "saved_videos", "ai_chats",
    "ai_chat_practice_items", "ai_chat_assistant_attempts", "ai_chat_tool_calls",
  ];
  const other = () => [
    ...tables.map(table => row(table, "b")), row("ai_chat_messages", "b-user"), row("ai_chat_messages", "b-answer"),
  ];
  const before = other();
  assert.ok(before.every(Boolean));
  assert.equal(db.prepare("DELETE FROM phrases WHERE id='a'").run().changes, 1);
  assert.equal(row("phrase_meanings", "a"), undefined);
  assert.equal(row("phrase_examples", "a"), undefined);
  assert.equal(row("saved_videos", "a").origin_phrase_id, null);
  const target = row("ai_chat_practice_items", "a");
  assert.deepEqual([target.phrase_id, target.selected_meaning_id, target.text_snapshot], [null, null, "a"]);
  assert.equal(db.prepare("DELETE FROM ai_chats WHERE id='a'").run().changes, 1);
  for (const table of tables.filter(name => name.startsWith("ai_chat"))) assert.equal(row(table, "a"), undefined);
  assert.equal(row("ai_chat_messages", "a-user"), undefined);
  assert.equal(row("ai_chat_messages", "a-answer"), undefined);
  assert.deepEqual(other(), before);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

test("each chat keeps a single unique sequence index for ordered and exclusive writes", t => {
  const db = upgraded(t);
  const indexes = db.prepare("PRAGMA index_list(ai_chat_messages)").all().filter(index => {
    const columns = db.prepare("SELECT name FROM pragma_index_info(?) ORDER BY seqno").all(index.name);
    return columns.map(col => col.name).join(",") === "chat_id,sequence";
  });
  assert.deepEqual(indexes.map(index => index.unique), [1]);
  const plan = db.prepare("EXPLAIN QUERY PLAN SELECT * FROM ai_chat_messages WHERE chat_id=? ORDER BY sequence DESC LIMIT 10").all("a");
  assert.ok(plan.some(row => row.detail.includes(indexes[0].name)));
  assert.throws(() => db.exec("UPDATE ai_chat_messages SET sequence=1 WHERE id='a-answer'"), /UNIQUE/);
});
