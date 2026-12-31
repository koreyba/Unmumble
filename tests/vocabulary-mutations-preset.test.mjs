import assert from "node:assert/strict";
import test from "node:test";
import { createSqliteFixture, executePlan } from "./helpers/vocabulary-plans.mjs";

test("preset add keeps legacy fields immutable and stores the user translation personally", async (t) => {
  const { database, planner, sqlite } = createSqliteFixture(t);
  sqlite.exec(`
    INSERT INTO phrases (
      id, text, pattern, translation, context, source_type, owner_id, status,
      created_at, updated_at
    ) VALUES (
      'phrase-run', 'run', '', 'бежать', 'run daily', 'preset', NULL, 'pick',
      '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z'
    );
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
    VALUES (
      'user-a', 'phrase-run', 'learned',
      '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z'
    );
  `);

  const first = await planner.planAddEntry("user-a", {
    text: "run",
    translation: "управлять",
    context: "run a company",
  });
  assert.equal(await executePlan(database, first, "receipt-preset-1"), 1);
  const retry = await planner.planAddEntry("user-a", {
    text: "RUN",
    translation: "УПРАВЛЯТЬ",
  });
  assert.equal(await executePlan(database, retry, "receipt-preset-2"), 1);

  assert.deepEqual({ ...sqlite.prepare(`
    SELECT translation, context, updated_at
    FROM phrases WHERE id = 'phrase-run'
  `).get() }, {
    translation: "бежать",
    context: "run daily",
    updated_at: "2026-08-29T10:00:00.000Z",
  });
  assert.deepEqual({ ...sqlite.prepare(`
    SELECT translation, normalized_translation, context
    FROM phrase_meanings
    WHERE user_id = 'user-a' AND phrase_id = 'phrase-run'
  `).get() }, {
    translation: "УПРАВЛЯТЬ",
    normalized_translation: "управлять",
    context: "run a company",
  });
  assert.equal(sqlite.prepare(`
    SELECT status FROM phrase_progress
    WHERE user_id = 'user-a' AND phrase_id = 'phrase-run'
  `).get().status, "learned");
});

test("preset add records an explicitly supplied equivalent translation as personal", async (t) => {
  const { database, planner, sqlite } = createSqliteFixture(t);
  sqlite.exec(`
    INSERT INTO phrases (
      id, text, pattern, translation, context, source_type, owner_id, status,
      created_at, updated_at
    ) VALUES (
      'phrase-run', 'run', '', 'Бежать', 'run daily', 'preset', NULL, 'pick',
      '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z'
    );
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
    VALUES (
      'user-a', 'phrase-run', 'to_learn',
      '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z'
    );
  `);

  const plan = await planner.planAddEntry("user-a", {
    text: "run",
    translation: "бежать",
    context: "a newly proposed context",
  });
  assert.equal(await executePlan(database, plan, "receipt-preset-equivalent"), 1);
  assert.equal(sqlite.prepare(`
    SELECT count(*) AS count
    FROM phrase_meanings
    WHERE user_id = 'user-a' AND phrase_id = 'phrase-run'
  `).get().count, 1);
  assert.deepEqual({ ...sqlite.prepare(`
    SELECT translation, context FROM phrase_meanings
    WHERE user_id = 'user-a' AND phrase_id = 'phrase-run'
  `).get() }, {
    translation: "бежать",
    context: "a newly proposed context",
  });
  assert.deepEqual({ ...sqlite.prepare(`
    SELECT translation, context FROM phrases WHERE id = 'phrase-run'
  `).get() }, {
    translation: "Бежать",
    context: "run daily",
  });
});
