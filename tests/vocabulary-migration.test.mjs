import assert from "node:assert/strict";
import test from "node:test";
import { singleMigration } from "./helpers/migration-checks.mjs";
import { migratedSqlite } from "./helpers/sqlite-d1.mjs";

test("0017 prevents case-insensitive custom duplicates per owner only", (t) => {
  const { sql } = singleMigration("0017");
  assert.match(sql, /CREATE UNIQUE INDEX `idx_phrases_custom_owner_text_nocase`/i);
  assert.match(sql, /WHERE .*source_type.*custom.*owner_id.*IS NOT NULL/i);

  const db = migratedSqlite(t);
  db.exec(`
    INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES
      ('user-1', '', '', 'now', 'now'),
      ('user-2', '', '', 'now', 'now');
    INSERT INTO phrases (
      id, text, pattern, source_type, owner_id, status, created_at, updated_at
    ) VALUES
      ('uniqueness-custom-1', 'Serendipity', '', 'custom', 'user-1', 'pick', 'now', 'now'),
      ('uniqueness-custom-2', 'serendipity', '', 'custom', 'user-2', 'pick', 'now', 'now'),
      ('uniqueness-preset-1', 'SERENDIPITY', '', 'preset', NULL, 'pick', 'now', 'now');
  `);
  assert.throws(() => db.exec(`
    INSERT INTO phrases (
      id, text, pattern, source_type, owner_id, status, created_at, updated_at
    ) VALUES ('uniqueness-custom-duplicate', 'SERENDIPITY', '', 'custom', 'user-1', 'pick', 'now', 'now');
  `), /UNIQUE constraint failed/);
});

test("0017 merges historical duplicates without losing learner-owned references", (t) => {
  const { sql } = singleMigration("0017");
  const db = migratedSqlite(t, { through: 16 });
  db.exec(`
    INSERT INTO users (id, email, display_name, created_at, updated_at)
    VALUES ('user-1', '', '', 'now', 'now');
    INSERT INTO phrases (
      id, text, pattern, translation, context, source_type, owner_id, status, created_at, updated_at
    ) VALUES
      ('historical-1', 'Run', '', '', '', 'custom', 'user-1', 'pick',
       '2026-08-29T10:00:00Z', '2026-08-29T10:00:00Z'),
      ('historical-2', 'run', '', 'бежать', 'run daily', 'custom', 'user-1', 'pick',
       '2026-08-29T10:01:00Z', '2026-08-29T10:03:00Z');
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at) VALUES
      ('user-1', 'historical-1', 'to_learn', '2026-08-29T10:00:00Z', '2026-08-29T10:01:00Z'),
      ('user-1', 'historical-2', 'learning_now', '2026-08-29T10:01:00Z', '2026-08-29T10:02:00Z');
    INSERT INTO phrase_examples (
      id, user_id, phrase_id, provider, external_id, query, caption, accent, metadata, created_at
    ) VALUES (
      'example-duplicate', 'user-1', 'historical-2', 'youtube', 'video:1', 'run',
      'I run daily.', '', '{}', '2026-08-29T10:01:00Z'
    );
    INSERT INTO saved_videos (
      id, user_id, youtube_video_id, origin_phrase_id, created_at, updated_at
    ) VALUES (
      'saved-duplicate', 'user-1', 'video', 'historical-2',
      '2026-08-29T10:01:00Z', '2026-08-29T10:01:00Z'
    );
    INSERT INTO phrase_meanings (
      id, user_id, phrase_id, translation, normalized_translation, context, created_at, updated_at
    ) VALUES
      ('meaning-canonical', 'user-1', 'historical-1', 'бежать', 'бежать', '',
       '2026-08-29T10:00:00Z', '2026-08-29T10:00:00Z'),
      ('meaning-duplicate', 'user-1', 'historical-2', 'Бежать', 'бежать', 'run daily',
       '2026-08-29T10:01:00Z', '2026-08-29T10:01:00Z'),
      ('meaning-unique', 'user-1', 'historical-2', 'управлять', 'управлять', 'run a company',
       '2026-08-29T10:02:00Z', '2026-08-29T10:02:00Z');
    INSERT INTO ai_chats (id, user_id, title, explanation_language, created_at, updated_at)
    VALUES ('chat-duplicate', 'user-1', '', 'ru', 'now', 'now');
    INSERT INTO ai_chat_practice_items (
      id, chat_id, phrase_id, text_snapshot, meaning_mode, selected_meaning_id,
      selected_meaning_snapshot, created_at, updated_at
    ) VALUES (
      'item-duplicate', 'chat-duplicate', 'historical-2', 'run', 'selected',
      'meaning-duplicate', 'Бежать', 'now', 'now'
    );
  `);

  db.exec(sql);

  assert.deepEqual({ ...db.prepare(`
    SELECT id, text, translation, context
    FROM phrases WHERE owner_id = 'user-1'
  `).get() }, {
    id: "historical-1",
    text: "Run",
    translation: "бежать",
    context: "run daily",
  });
  assert.deepEqual({ ...db.prepare(`
    SELECT phrase_id, status, created_at, updated_at
    FROM phrase_progress WHERE user_id = 'user-1'
  `).get() }, {
    phrase_id: "historical-1",
    status: "learning_now",
    created_at: "2026-08-29T10:00:00Z",
    updated_at: "2026-08-29T10:02:00Z",
  });
  assert.equal(
    db.prepare("SELECT phrase_id FROM phrase_examples WHERE id = 'example-duplicate'").get().phrase_id,
    "historical-1",
  );
  assert.equal(
    db.prepare("SELECT origin_phrase_id FROM saved_videos WHERE id = 'saved-duplicate'").get().origin_phrase_id,
    "historical-1",
  );
  assert.deepEqual(db.prepare(`
    SELECT id, phrase_id, translation, context, updated_at
    FROM phrase_meanings ORDER BY id
  `).all().map((row) => ({ ...row })), [{
    id: "meaning-canonical",
    phrase_id: "historical-1",
    translation: "бежать",
    context: "run daily",
    updated_at: "2026-08-29T10:01:00Z",
  }, {
    id: "meaning-unique",
    phrase_id: "historical-1",
    translation: "управлять",
    context: "run a company",
    updated_at: "2026-08-29T10:02:00Z",
  }]);
  assert.deepEqual({ ...db.prepare(`
    SELECT phrase_id, selected_meaning_id, selected_meaning_snapshot
    FROM ai_chat_practice_items WHERE id = 'item-duplicate'
  `).get() }, {
    phrase_id: "historical-1",
    selected_meaning_id: "meaning-canonical",
    selected_meaning_snapshot: "Бежать",
  });
  assert.equal(
    db.prepare(`
      SELECT count(*) AS count
      FROM sqlite_master
      WHERE type = 'index' AND name = 'idx_phrases_custom_owner_text_nocase'
    `).get().count,
    1,
  );
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});

test("0028 keeps a selected card's ID and splits extra personal translations without losing progress or context", (t) => {
  const db = migratedSqlite(t, { through: 27 });
  db.exec(`
    INSERT INTO users (id, created_at, updated_at) VALUES ('a',0,0), ('b',0,0);
    INSERT INTO phrases (id,text,pattern,source_type,created_at,updated_at)
      VALUES ('fixture','Run','Run','preset',0,0);
    INSERT INTO phrase_progress (user_id,phrase_id,status,practice_meaning_id,created_at,updated_at)
      VALUES ('a','fixture','learnt','second',0,1), ('b','fixture','learning_now','',2,3);
    INSERT INTO phrase_meanings (id,user_id,phrase_id,translation,normalized_translation,context,created_at,updated_at)
      VALUES ('first','a','fixture','бегать','бегать','daily',0,0),
             ('second','a','fixture','управлять','управлять','company',1,1),
             ('private','b','fixture','запускать','запускать','app',2,2);
  `);
  const { name, sql } = singleMigration("0028");
  assert.equal(name, "0028_practice_cards.sql");
  db.exec(sql);
  const rows = db.prepare(`
    SELECT m.id, m.phrase_id, m.context, p.owner_id, g.user_id, g.status, g.practice_meaning_id
    FROM phrase_meanings m JOIN phrases p ON p.id=m.phrase_id
    JOIN phrase_progress g ON g.phrase_id=p.id AND g.user_id=m.user_id ORDER BY m.id
  `).all().map(row => ({...row}));
  assert.notEqual(rows[0].phrase_id, "fixture");
  assert.deepEqual(rows, [
    {id:"first", phrase_id:rows[0].phrase_id, context:"daily", owner_id:"a", user_id:"a", status:"learnt", practice_meaning_id:"first"},
    {id:"private", phrase_id:"fixture", context:"app", owner_id:null, user_id:"b", status:"learning_now", practice_meaning_id:""},
    {id:"second", phrase_id:"fixture", context:"company", owner_id:null, user_id:"a", status:"learnt", practice_meaning_id:"second"},
  ]);
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);
});
