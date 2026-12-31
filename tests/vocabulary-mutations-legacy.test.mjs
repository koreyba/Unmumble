import assert from "node:assert/strict";
import test from "node:test";
import { createSqliteFixture, executePlan } from "./helpers/vocabulary-plans.mjs";

test("owner-scoped legacy meaning is atomically promoted to a personal meaning", async (t) => {
  const { database, planner, sqlite } = createSqliteFixture(t);
  sqlite.exec(`
    INSERT INTO phrases (
      id, text, pattern, translation, context, source_type, owner_id, status,
      created_at, updated_at
    ) VALUES (
      'phrase-legacy', 'break even', '', 'окупаться', 'the business breaks even',
      'custom', 'user-a', 'pick',
      '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z'
    );
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
    VALUES (
      'user-a', 'phrase-legacy', 'learning_now',
      '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z'
    );
  `);

  const promoted = await planner.planUpdateMeaning("user-a", {
    meaningId: "legacy:phrase-legacy",
    phraseId: "phrase-legacy",
    expectedTranslation: "окупаться",
    expectedContext: "the business breaks even",
    translation: "выходить в ноль",
    context: "the startup broke even",
  });
  assert.match(promoted.canonicalResult.meaningId, /^meaning-/u);
  assert.equal(promoted.entityId, promoted.canonicalResult.meaningId);
  assert.equal(await executePlan(database, promoted, "receipt-promote-legacy"), 1);

  assert.deepEqual({ ...sqlite.prepare(`
    SELECT translation, context FROM phrases WHERE id = 'phrase-legacy'
  `).get() }, { translation: "", context: "" });
  assert.deepEqual({ ...sqlite.prepare(`
    SELECT id, translation, normalized_translation, context
    FROM phrase_meanings
    WHERE user_id = 'user-a' AND phrase_id = 'phrase-legacy'
  `).get() }, {
    id: promoted.canonicalResult.meaningId,
    translation: "выходить в ноль",
    normalized_translation: "выходить в ноль",
    context: "the startup broke even",
  });
  assert.equal(sqlite.prepare(`
    SELECT status FROM phrase_progress
    WHERE user_id = 'user-a' AND phrase_id = 'phrase-legacy'
  `).get().status, "learning_now");

  const directlyUpdated = await planner.planUpdateMeaning("user-a", {
    meaningId: promoted.canonicalResult.meaningId,
    phraseId: "phrase-legacy",
    expectedTranslation: "выходить в ноль",
    expectedContext: "the startup broke even",
    translation: "достигать безубыточности",
  });
  assert.equal(await executePlan(database, directlyUpdated, "receipt-update-promoted"), 1);
  assert.equal(sqlite.prepare(`
    SELECT translation FROM phrase_meanings WHERE id = ?
  `).get(promoted.canonicalResult.meaningId).translation, "достигать безубыточности");
});

test("scoped legacy promotion rejects stale, mismatched, and foreign targets", async (t) => {
  for (const attempted of [
    {
      userId: "user-a",
      meaningId: "legacy:phrase-legacy",
      phraseId: "phrase-legacy",
      expectedTranslation: "устаревший перевод",
    },
    {
      userId: "user-a",
      meaningId: "legacy:phrase-other",
      phraseId: "phrase-legacy",
      expectedTranslation: "окупаться",
    },
    {
      userId: "user-b",
      meaningId: "legacy:phrase-legacy",
      phraseId: "phrase-legacy",
      expectedTranslation: "окупаться",
    },
  ]) {
    const { database, planner, sqlite } = createSqliteFixture(t);
    sqlite.exec(`
      INSERT INTO phrases (
        id, text, pattern, translation, context, source_type, owner_id, status,
        created_at, updated_at
      ) VALUES (
        'phrase-legacy', 'break even', '', 'окупаться', 'the business breaks even',
        'custom', 'user-a', 'pick',
        '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z'
      );
      INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
      VALUES (
        'user-a', 'phrase-legacy', 'learning_now',
        '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z'
      );
    `);
    const plan = await planner.planUpdateMeaning(attempted.userId, {
      meaningId: attempted.meaningId,
      phraseId: attempted.phraseId,
      expectedTranslation: attempted.expectedTranslation,
      expectedContext: "the business breaks even",
      translation: "выходить в ноль",
    });
    await assert.rejects(
      executePlan(database, plan, `receipt-${attempted.userId}-${attempted.meaningId}`),
      /CHECK constraint failed/u,
    );
    assert.deepEqual({ ...sqlite.prepare(`
      SELECT translation, context FROM phrases WHERE id = 'phrase-legacy'
    `).get() }, {
      translation: "окупаться",
      context: "the business breaks even",
    });
    assert.equal(sqlite.prepare("SELECT count(*) AS count FROM phrase_meanings").get().count, 0);

  }
});
