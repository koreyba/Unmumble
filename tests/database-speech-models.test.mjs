import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { applyMigrations } from "./helpers/migrations.mjs";

test("upgrading an existing 0046 database keeps the user and starts with no voice or R2 usage", t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  applyMigrations(db, { through: 46 });
  db.exec("INSERT INTO users (id, google_sub, preferred_name, created_at, updated_at) VALUES ('old', 'sub', 'Alex', 't', 't')");
  applyMigrations(db, { after: 46, through: 48 });
  const user = db.prepare("SELECT google_sub, preferred_name, chat_voice FROM users WHERE id='old'").get();
  assert.deepEqual({ ...user }, { google_sub: "sub", preferred_name: "Alex", chat_voice: null });
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM speech_model_quota").get().n, 0);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});
