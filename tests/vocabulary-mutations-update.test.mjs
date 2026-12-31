import assert from "node:assert/strict";
import test from "node:test";
import { createSqliteFixture, executePlan } from "./helpers/vocabulary-plans.mjs";

test("update-meaning plans an owned active update while preserving omitted context", async (t) => {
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
      'user-a', 'phrase-run', 'learnt',
      '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z'
    );
    INSERT INTO phrase_meanings (
      id, user_id, phrase_id, translation, normalized_translation, context,
      created_at, updated_at
    ) VALUES (
      'meaning-run', 'user-a', 'phrase-run', 'управлять', 'управлять',
      'run a company', '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z'
    );
  `);

  const plan = await planner.planUpdateMeaning("user-a", {
    meaningId: " meaning-run ",
    phraseId: "phrase-run",
    expectedTranslation: "управлять",
    expectedContext: "run a company",
    translation: "  Руководить  ",
  });
  assert.deepEqual({
    operation: plan.operation,
    targetKey: plan.targetKey,
    canonicalArgs: plan.canonicalArgs,
    canonicalResult: plan.canonicalResult,
    entityType: plan.entityType,
    entityId: plan.entityId,
  }, {
    operation: "vocabulary.update-meaning/v1",
    targetKey: "meaning-run",
    canonicalArgs: {
      meaningId: "meaning-run",
      phraseId: "phrase-run",
      expectedTranslation: "управлять",
      expectedContext: "run a company",
      translation: "Руководить",
    },
    canonicalResult: {
      ok: true,
      updated: true,
      meaningId: "meaning-run",
      translation: "Руководить",
    },
    entityType: "meaning",
    entityId: "meaning-run",
  });
  assert.equal(await executePlan(database, plan, "receipt-update-1"), 1);
  assert.deepEqual({ ...sqlite.prepare(`
    SELECT translation, normalized_translation, context
    FROM phrase_meanings WHERE id = 'meaning-run'
  `).get() }, {
    translation: "Руководить",
    normalized_translation: "руководить",
    context: "run a company",
  });
});

test("an update can replace the context of a personal meaning", async (t) => {
  const { database, planner, sqlite } = createSqliteFixture(t);
  sqlite.exec(`
    INSERT INTO phrases (
      id, text, pattern, translation, context, source_type, owner_id, status,
      created_at, updated_at
    ) VALUES (
      'phrase-run', 'run', '', '', '', 'preset', NULL, 'pick',
      '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z'
    );
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
    VALUES (
      'user-a', 'phrase-run', 'to_learn',
      '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z'
    );
  `);

  const meaningId = "meaning-run";
  sqlite.prepare(`
    INSERT INTO phrase_meanings (
      id, user_id, phrase_id, translation, normalized_translation, context, created_at, updated_at
    ) VALUES (?, 'user-a', 'phrase-run', 'управлять', 'управлять', '',
      '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z')
  `).run(meaningId);

  const replaced = await planner.planUpdateMeaning("user-a", {
    meaningId,
    phraseId: "phrase-run",
    expectedTranslation: "управлять",
    expectedContext: "",
    translation: "руководить",
    context: "run the department",
  });
  assert.equal(await executePlan(database, replaced, "receipt-context-4"), 1);
  assert.deepEqual({ ...sqlite.prepare(`
    SELECT translation, context FROM phrase_meanings WHERE id = ?
  `).get(meaningId) }, {
    translation: "руководить",
    context: "run the department",
  });
});

test("update-meaning compare-and-swap rejects a stale or wrong selected meaning", async (t) => {
  const { database, planner, sqlite } = createSqliteFixture(t);
  sqlite.exec(`
    INSERT INTO phrases (
      id, text, pattern, translation, context, source_type, owner_id, status,
      created_at, updated_at
    ) VALUES (
      'phrase-run', 'run', '', '', '', 'custom', 'user-a', 'pick',
      '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z'
    );
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
    VALUES (
      'user-a', 'phrase-run', 'learning_now',
      '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z'
    );
    INSERT INTO phrase_meanings (
      id, user_id, phrase_id, translation, normalized_translation, context,
      created_at, updated_at
    ) VALUES (
      'meaning-run', 'user-a', 'phrase-run', 'управлять', 'управлять',
      'run a company', '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z'
    );
  `);

  const stale = await planner.planUpdateMeaning("user-a", {
    meaningId: "meaning-run",
    phraseId: "phrase-run",
    expectedTranslation: "управлять",
    expectedContext: "run a company",
    translation: "руководить",
  });
  sqlite.exec(`
    UPDATE phrase_meanings
    SET translation = 'вести', normalized_translation = 'вести', context = 'lead a team'
    WHERE id = 'meaning-run'
  `);
  await assert.rejects(
    executePlan(database, stale, "receipt-stale-update"),
    /CHECK constraint failed/u,
  );
  assert.deepEqual({ ...sqlite.prepare(`
    SELECT translation, context FROM phrase_meanings WHERE id = 'meaning-run'
  `).get() }, { translation: "вести", context: "lead a team" });

  const wrongEntry = await planner.planUpdateMeaning("user-a", {
    meaningId: "meaning-run",
    phraseId: "phrase-other",
    expectedTranslation: "вести",
    expectedContext: "lead a team",
    translation: "руководить",
  });
  await assert.rejects(
    executePlan(database, wrongEntry, "receipt-wrong-entry"),
    /CHECK constraint failed/u,
  );
  assert.equal(sqlite.prepare("SELECT count(*) AS count FROM mutation_receipts").get().count, 0);
});
