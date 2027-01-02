import assert from "node:assert/strict";
import test from "node:test";
import { applyMigrations } from "./helpers/migrations.mjs";
import { settingsQuery } from "../lib/progress/settings.ts";
import { readPracticeCards } from "../lib/vocabulary/practice-cards.ts";
import { migratedSqlite, SQLiteD1Database } from "./helpers/sqlite-d1.mjs";

function englishLearner(t) {
  const db = migratedSqlite(t, { through: 50 });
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
  applyMigrations(db, { after: 50, through: 51 });
  return db;
}

function checkEnglish(db) {
  for (const table of ["phrases", "ai_chats", "progress_settings", "progress_awards",
    "progress_playback_days", "progress_chat_start", "progress_chat_words"]) {
    const owner = table === "phrases" ? "owner_id" : "user_id";
    const rows = db.prepare(`SELECT learning_language FROM ${table} WHERE ${owner} = 'learner'`).all();
    assert.deepEqual(rows.map(row => row.learning_language), ["en"], table);
  }
  assert.equal(db.prepare("SELECT chat_customization FROM users WHERE id='learner'").get().chat_customization, '{"englishLevel":"B1"}');
  assert.equal(db.prepare("SELECT text_key FROM phrases WHERE id='p'").get().text_key, "gift");
  assert.equal(db.prepare("SELECT user_id FROM ai_chats WHERE id='c'").get().user_id, "learner");
  assert.deepEqual({ ...db.prepare("SELECT * FROM progress_settings").get() },
    { user_id: "learner", learning_language: "en", goal: 20, league_alias: "MEMBER", league_share_name: 1 });
  assert.deepEqual({ ...db.prepare("SELECT stars,level FROM progress_awards").get() }, { stars: 2, level: 3 });
  assert.equal(db.prepare("SELECT day FROM progress_playback_days").get().day, "2026-03-03");
  assert.equal(db.prepare("SELECT prior_uses FROM progress_chat_start").get().prior_uses, 7);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
}

test("0051 preserves English data and the previous Worker's conflict targets", t => {
  const db = englishLearner(t);
  checkEnglish(db);
  db.exec(`
    INSERT INTO progress_settings (user_id, goal) VALUES ('learner', 10)
      ON CONFLICT(user_id) DO UPDATE SET goal = excluded.goal;
    INSERT INTO progress_awards (user_id, track, stars) VALUES ('learner', 'saved', 3)
      ON CONFLICT(user_id, track) DO UPDATE SET stars = excluded.stars;
    INSERT INTO progress_playback_days (user_id, day) VALUES ('learner','2026-03-03')
      ON CONFLICT(user_id, day) DO NOTHING;
    INSERT INTO progress_chat_start (user_id, prior_uses) VALUES ('learner', 0)
      ON CONFLICT(user_id) DO NOTHING;
    INSERT INTO progress_chat_words (user_id, day, fingerprint) VALUES ('learner', '2026-03-03', 'new')
      ON CONFLICT(user_id, day, fingerprint) DO NOTHING;
    INSERT INTO saved_videos (id, user_id, youtube_video_id, created_at, updated_at)
      VALUES ('v', 'learner', 'abc123abc45', 'x', 'x')
      ON CONFLICT(user_id, youtube_video_id) DO UPDATE SET updated_at = excluded.updated_at;
  `);
  assert.equal(db.prepare("SELECT goal FROM progress_settings").get().goal, 10);
  assert.equal(db.prepare("SELECT stars FROM progress_awards").get().stars, 3);
  assert.equal(db.prepare("SELECT learning_language FROM progress_chat_words WHERE fingerprint='new'").get().learning_language, "en");
});

test("0051 supports indexed English lookups while retaining legacy indexes", async t => {
  const db = englishLearner(t);
  const d1 = new SQLiteD1Database(db, { metrics: true });
  const cards = await readPracticeCards(d1, "learner", ["Gift"]);
  assert.ok(cards.some(row => row.id === "p"));
  const plan = db.prepare("EXPLAIN QUERY PLAN " + d1.metrics.statements[0]).all().map(row => row.detail).join("\n");
  assert.match(plan, /SEARCH p USING INDEX idx_phrases_bridge_preset .*text_key=/);
  assert.match(plan, /SEARCH p USING INDEX idx_phrases_bridge_custom .*text_key=/);
});

test("a conflicting league alias never returns another learner's goal", async t => {
  const db = migratedSqlite(t);
  db.exec(`
    INSERT INTO users (id, created_at, updated_at) VALUES ('first','x','x'), ('second','x','x');
    INSERT INTO progress_settings (user_id, goal, league_alias) VALUES ('first', 20, 'TAKEN');
  `);
  const join = settingsQuery(new SQLiteD1Database(db), "second", { joined: true });
  assert.equal(await join.bind("second", "TAKEN", 1).first(), null);
  assert.deepEqual(db.prepare("SELECT user_id, league_share_name FROM progress_settings").all().map(r => ({ ...r })),
    [{ user_id: "first", league_share_name: 0 }]);
});

test("0052 preserves English data while giving each course its own keys and cascades", t => {
  const db = englishLearner(t);
  applyMigrations(db, { after: 51, through: 52 });
  checkEnglish(db);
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
