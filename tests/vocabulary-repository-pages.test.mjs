import assert from "node:assert/strict";
import test from "node:test";
import { createFixture } from "./helpers/learner-repositories.mjs";

test("vocabulary stats count saved entries once per tab and source, scoped to the current learner", async (t) => {
  const { vocabulary, sqlite } = createFixture(t);
  sqlite.exec(`
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at) VALUES
      ('user-a', 'phrase-a', 'learnt', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
      ('user-a', 'phrase-b', 'learning_now', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
      ('user-b', 'phrase-b', 'pick', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
  `);
  assert.deepEqual(await vocabulary.getStats("user-a"), {
    total: 2,
    byCategory: { to_learn: 0, learning: 0, learned: 2 },
    bySource: { catalog: 1, custom: 1 },
    sourcesByCategory: {
      to_learn: { catalog: 0, custom: 0 },
      learning: { catalog: 0, custom: 0 },
      learned: { catalog: 1, custom: 1 },
    },
  });
  assert.equal((await vocabulary.getStats("user-b")).total, 1);
});

test("vocabulary pages traverse every owned entry without duplicates and filter canonical categories", async (t) => {
  const { vocabulary, sqlite } = createFixture(t);
  const insertPhrase = sqlite.prepare(`
    INSERT INTO phrases (
      id, text, pattern, translation, context, source_type, owner_id, status,
      created_at, updated_at
    ) VALUES (?, ?, '', '', '', 'custom', ?, 'pick', ?, ?)
  `);
  const insertProgress = sqlite.prepare(`
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
  `);
  for (const row of [
    ["phrase-sqlite-newest", "sqlite newest", "user-a", "to_learn", "2026-08-29 23:00:00"],
    ["phrase-learning-b", "learning b", "user-a", "learning_now", "2026-08-29T12:00:00.000Z"],
    ["phrase-learning-a", "learning a", "user-a", "learning_now", "2026-08-29T12:00:00.000Z"],
    ["phrase-legacy-learnt", "legacy learnt", "user-a", "learnt", "2026-08-29T11:50:00.000Z"],
    ["phrase-new-learned", "new learned", "user-a", "learned", "2026-08-29T11:40:00.000Z"],
    ["phrase-to-learn", "to learn", "user-a", "to_learn", "2026-08-29T11:30:00.000Z"],
    ["phrase-sqlite-b", "sqlite b", "user-a", "to_learn", "2026-08-29 11:20:00"],
    ["phrase-sqlite-a", "sqlite a", "user-a", "to_learn", "2026-08-29 11:20:00"],
    ["phrase-sqlite-old", "sqlite old", "user-a", "to_learn", "2026-08-28 11:20:00"],
    ["phrase-foreign", "foreign", "user-b", "learning_now", "2026-08-29T12:30:00.000Z"],
  ]) {
    const [id, text, userId, status, timestamp] = row;
    insertPhrase.run(id, text, userId, timestamp, timestamp);
    insertProgress.run(userId, id, status, timestamp, timestamp);
  }

  const collected = [];
  let cursor = null;
  do {
    const page = await vocabulary.listPage("user-a", {
      category: "all",
      limit: 2,
      cursor,
    });
    collected.push(...page.entries.map(({ phraseId }) => phraseId));
    cursor = page.nextCursor;
    assert.equal(page.hasMore, cursor !== null);
  } while (cursor);

  assert.deepEqual(collected, [
    "phrase-sqlite-newest",
    "phrase-learning-b",
    "phrase-learning-a",
    "phrase-legacy-learnt",
    "phrase-new-learned",
    "phrase-to-learn",
    "phrase-sqlite-b",
    "phrase-sqlite-a",
    "phrase-shared",
    "phrase-sqlite-old",
  ]);
  assert.equal(new Set(collected).size, collected.length);
  assert.equal(collected.includes("phrase-foreign"), false);

  const categories = async (category) => {
    const page = await vocabulary.listPage("user-a", { category, limit: 20 });
    assert.equal(page.hasMore, false);
    assert.equal(page.nextCursor, null);
    return page.entries.map(({ phraseId, status }) => ({ phraseId, status }));
  };
  assert.deepEqual(await categories("learning"), [
    { phraseId: "phrase-learning-b", status: "learning_now" },
    { phraseId: "phrase-learning-a", status: "learning_now" },
  ]);
  assert.deepEqual(await categories("learned"), [
    { phraseId: "phrase-legacy-learnt", status: "learnt" },
    { phraseId: "phrase-new-learned", status: "learned" },
    { phraseId: "phrase-shared", status: "learned" },
  ]);
  assert.deepEqual(await categories("to_learn"), [
    { phraseId: "phrase-sqlite-newest", status: "to_learn" },
    { phraseId: "phrase-to-learn", status: "to_learn" },
    { phraseId: "phrase-sqlite-b", status: "to_learn" },
    { phraseId: "phrase-sqlite-a", status: "to_learn" },
    { phraseId: "phrase-sqlite-old", status: "to_learn" },
  ]);
});
