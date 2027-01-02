import assert from "node:assert/strict";
import test from "node:test";
import { applyMigrations } from "./helpers/migrations.mjs";
import { migratedSqlite } from "./helpers/sqlite-d1.mjs";

test("0050 keeps existing learning data in English, with independent keys and cascades", t => {
  const db = migratedSqlite(t, { through: 49 });
  db.exec(`
    INSERT INTO users (id,created_at,updated_at,chat_customization)
      VALUES ('learner','x','x','{"englishLevel":"B1"}');
    INSERT INTO phrases (id,text,pattern,source_type,owner_id,created_at,updated_at)
      VALUES ('p','Gift','','custom','learner','x','x');
    INSERT INTO ai_chats (id,user_id,created_at,updated_at) VALUES ('c','learner','x','x');
    INSERT INTO progress_settings (user_id,goal,league_alias,league_share_name)
      VALUES ('learner',20,'MEMBER',1);
    INSERT INTO progress_awards (user_id,track,stars,level) VALUES ('learner','saved',2,3);
    INSERT INTO progress_playback_days (user_id,day) VALUES ('learner','2026-03-03');
    INSERT INTO progress_chat_start (user_id,prior_uses) VALUES ('learner',7);
    INSERT INTO progress_chat_words (user_id,day,fingerprint) VALUES ('learner','2026-03-03','example');
  `);
  applyMigrations(db, { after: 49, through: 50 });
  for (const table of ["phrases", "ai_chats", "progress_settings", "progress_awards",
    "progress_playback_days", "progress_chat_start", "progress_chat_words"]) {
    assert.equal(db.prepare(`SELECT learning_language FROM ${table} WHERE learning_language <> 'en'`).get(), undefined);
  }
  assert.equal(db.prepare("SELECT chat_customization FROM users WHERE id='learner'").get().chat_customization, '{"englishLevel":"B1"}');
  assert.equal(db.prepare("SELECT text_key FROM phrases WHERE id='p'").get().text_key, "gift");
  assert.equal(db.prepare("SELECT user_id FROM ai_chats WHERE id='c'").get().user_id, "learner");
  assert.deepEqual({ ...db.prepare("SELECT * FROM progress_settings").get() },
    { user_id: "learner", learning_language: "en", goal: 20, league_alias: "MEMBER", league_share_name: 1 });
  assert.deepEqual({ ...db.prepare("SELECT stars,level FROM progress_awards").get() }, { stars: 2, level: 3 });
  assert.equal(db.prepare("SELECT day FROM progress_playback_days").get().day, "2026-03-03");
  assert.equal(db.prepare("SELECT prior_uses FROM progress_chat_start").get().prior_uses, 7);
  db.exec(`
    INSERT INTO progress_chat_start (user_id,learning_language,prior_uses) VALUES ('learner','de',0);
    INSERT INTO progress_chat_words (user_id,learning_language,day,fingerprint)
      VALUES ('learner','de','2026-03-03','example');
    DELETE FROM progress_chat_start WHERE learning_language='de';
  `);
  assert.deepEqual(db.prepare("SELECT learning_language FROM progress_chat_words").all().map(row => row.learning_language), ["en"]);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

test("the German collection is shared once and home links reference real catalog phrases", async t => {
  const { GERMAN_CARDS, GERMAN_HOME_SAMPLES } = await import("../lib/catalog/german.ts");
  const db = migratedSqlite(t);
  const rows = db.prepare(`
    SELECT p.id, p.text, a.rank FROM phrases p
    JOIN catalog_phrase_analysis a ON p.id = a.phrase_id
    WHERE p.learning_language = 'de' AND p.source_type = 'preset' AND p.owner_id IS NULL
      AND a.active = 1 AND a.kind = 'lexicon' AND a.search_query = p.text
    ORDER BY a.rank
  `).all();
  assert.deepEqual(rows.map(row => ({ ...row })), GERMAN_CARDS);
  assert.equal(new Set(rows.map(row => row.text)).size, rows.length);
  for (const sample of GERMAN_HOME_SAMPLES) assert.ok(rows.some(row => row.text === sample.phrase));
});
