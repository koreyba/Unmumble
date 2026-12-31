import assert from "node:assert/strict";
import test from "node:test";
import { createSqliteFixture, executePlan } from "./helpers/vocabulary-plans.mjs";

test("add-entry domain statements create one custom entry and compose atomically with a receipt", async (t) => {
  const { database, planner, sqlite } = createSqliteFixture(t);
  const first = await planner.planAddEntry("user-a", {
    text: "  Break   Even ",
    translation: " окупаться ",
    context: "The company broke even.",
  });

  assert.equal(await executePlan(database, first, "receipt-1"), 1);
  assert.deepEqual({ ...sqlite.prepare(`
    SELECT phrases.text, phrases.translation, phrases.context, phrases.owner_id,
      progress.status
    FROM phrases
    JOIN phrase_progress AS progress ON progress.phrase_id = phrases.id
    WHERE progress.user_id = 'user-a' AND phrases.text = 'Break Even' COLLATE NOCASE
  `).get() }, {
    text: "Break Even",
    translation: "",
    context: "",
    owner_id: "user-a",
    status: "to_learn",
  });
  assert.deepEqual({ ...sqlite.prepare(`
    SELECT translation, normalized_translation, context
    FROM phrase_meanings WHERE user_id = 'user-a'
  `).get() }, {
    translation: "окупаться",
    normalized_translation: "окупаться",
    context: "The company broke even.",
  });

  const retry = await planner.planAddEntry("user-a", {
    text: "break even",
    translation: "ОКУПАТЬСЯ",
  });
  assert.equal(await executePlan(database, retry, "receipt-2"), 1);
  assert.equal(sqlite.prepare(`
    SELECT count(*) AS count
    FROM phrases
    WHERE owner_id = 'user-a' AND text = 'break even' COLLATE NOCASE
  `).get().count, 1);
  assert.equal(sqlite.prepare(`
    SELECT context FROM phrase_meanings
    WHERE user_id = 'user-a' AND normalized_translation = 'окупаться'
  `).get().context, "The company broke even.");
});

test("explicit add activates only pick while preserving every active status", async (t) => {
  const { database, planner, sqlite } = createSqliteFixture(t);
  const statuses = ["pick", "to_learn", "learning_now", "learnt", "learned"];
  for (const [index, status] of statuses.entries()) {
    sqlite.prepare(`
      INSERT INTO phrases (
        id, text, pattern, translation, context, source_type, owner_id, status,
        created_at, updated_at
      ) VALUES (?, ?, '', '', '', 'preset', NULL, 'pick', ?, ?)
    `).run(
      `phrase-${status}`,
      `entry ${status}`,
      "2026-08-29T10:00:00.000Z",
      "2026-08-29T10:00:00.000Z",
    );
    sqlite.prepare(`
      INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
      VALUES ('user-a', ?, ?, ?, ?)
    `).run(
      `phrase-${status}`,
      status,
      "2026-08-29T10:00:00.000Z",
      "2026-08-29T10:00:00.000Z",
    );
    const plan = await planner.planAddEntry("user-a", { text: `entry ${status}` });
    assert.equal(await executePlan(database, plan, `receipt-status-${index}`), 1);
  }

  assert.deepEqual(sqlite.prepare(`
    SELECT phrase_id, status
    FROM phrase_progress
    WHERE user_id = 'user-a' AND phrase_id LIKE 'phrase-%'
    ORDER BY phrase_id
  `).all().map((row) => ({ ...row })), [
    { phrase_id: "phrase-learned", status: "learned" },
    { phrase_id: "phrase-learning_now", status: "learning_now" },
    { phrase_id: "phrase-learnt", status: "learnt" },
    { phrase_id: "phrase-pick", status: "to_learn" },
    { phrase_id: "phrase-to_learn", status: "to_learn" },
  ]);
});

test("concurrent custom adds retain the losing translation as a personal meaning", async (t) => {
  const { database, planner, sqlite } = createSqliteFixture(t);
  const first = await planner.planAddEntry("user-a", {
    text: "break even",
    translation: "окупаться",
    context: "cover the costs",
  });
  const concurrent = await planner.planAddEntry("user-a", {
    text: "BREAK EVEN",
    translation: "выйти в ноль",
    context: "reach zero profit",
  });

  assert.equal(await executePlan(database, first, "receipt-race-1"), 1);
  assert.equal(await executePlan(database, concurrent, "receipt-race-2"), 1);
  assert.equal(sqlite.prepare(`
    SELECT count(*) AS count
    FROM phrases
    WHERE owner_id = 'user-a' AND text = 'break even' COLLATE NOCASE
  `).get().count, 1);
  assert.deepEqual({ ...sqlite.prepare(`
    SELECT translation, context
    FROM phrases
    WHERE owner_id = 'user-a' AND text = 'break even' COLLATE NOCASE
  `).get() }, {
    translation: "",
    context: "",
  });
  assert.deepEqual(sqlite.prepare(`
    SELECT translation, normalized_translation, context
    FROM phrase_meanings
    WHERE user_id = 'user-a'
    ORDER BY normalized_translation
  `).all().map((row) => ({ ...row })), [{
    translation: "выйти в ноль",
    normalized_translation: "выйти в ноль",
    context: "reach zero profit",
  }, {
    translation: "окупаться",
    normalized_translation: "окупаться",
    context: "cover the costs",
  }]);
  assert.equal(sqlite.prepare("SELECT count(*) AS count FROM mutation_receipts").get().count, 2);
});

test("re-adding a removed entry refreshes recency while an active duplicate keeps it", async (t) => {
  const { database, planner, sqlite } = createSqliteFixture(t);
  sqlite.exec(`
    INSERT INTO phrases (
      id, text, pattern, translation, context, source_type, owner_id, status,
      created_at, updated_at
    ) VALUES
      ('phrase-single-pick', 'single pick', '', '', '', 'preset', NULL, 'pick', 'old', 'old'),
      ('phrase-single-active', 'single active', '', '', '', 'preset', NULL, 'pick', 'old', 'old');
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at) VALUES
      ('user-a', 'phrase-single-pick', 'pick', '2026-08-01T00:00:00.000Z', '2026-08-01T00:00:00.000Z'),
      ('user-a', 'phrase-single-active', 'learning_now', '2026-08-02T00:00:00.000Z', '2026-08-02T00:00:00.000Z');
  `);

  for (const text of ["single pick", "single active"]) {
    const plan = await planner.planAddEntry("user-a", { text });
    assert.equal(await executePlan(database, plan, `receipt-${text}`), 1);
  }
  const rows = Object.fromEntries(sqlite.prepare(`
    SELECT phrase_id, status, created_at, updated_at
    FROM phrase_progress
    WHERE user_id = 'user-a'
  `).all().map((row) => [row.phrase_id, { ...row }]));
  assert.deepEqual(rows["phrase-single-pick"], {
    phrase_id: "phrase-single-pick",
    status: "to_learn",
    created_at: "2026-08-29T12:00:00.000Z",
    updated_at: "2026-08-29T12:00:00.000Z",
  });
  assert.deepEqual(rows["phrase-single-active"], {
    phrase_id: "phrase-single-active",
    status: "learning_now",
    created_at: "2026-08-02T00:00:00.000Z",
    updated_at: "2026-08-02T00:00:00.000Z",
  });
});
