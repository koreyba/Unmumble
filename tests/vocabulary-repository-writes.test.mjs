import assert from "node:assert/strict";
import test from "node:test";
import { createFixture, hasCode } from "./helpers/learner-repositories.mjs";

test("agent vocabulary writes are idempotent, owner-scoped, and status-safe", async (t) => {
  const { vocabulary, sqlite } = createFixture(t);

  const first = await vocabulary.addEntry("user-a", {
    text: "serendipity",
    translation: "счастливая случайность",
    context: "a lucky discovery",
  });
  const duplicate = await vocabulary.addEntry("user-a", {
    text: "  SERENDIPITY  ",
    translation: "счастливая случайность",
    context: "a lucky discovery",
  });
  assert.equal(first.created, true);
  assert.equal(duplicate.created, false);
  assert.equal(duplicate.entry.phraseId, first.entry.phraseId);
  assert.equal(duplicate.entry.status, "to_learn");
  assert.deepEqual(duplicate.entry.meanings.map(({ translation }) => translation), [
    "счастливая случайность",
  ]);
  assert.equal(duplicate.entry.meanings[0].source, "personal");
  assert.deepEqual({ ...sqlite.prepare(`
    SELECT translation, context FROM phrases WHERE id = ?
  `).get(first.entry.phraseId) }, { translation: "", context: "" });
  const firstMeaning = duplicate.entry.meanings[0];
  const revisedFirstMeaning = await vocabulary.updateMeaning("user-a", {
    meaningId: firstMeaning.id,
    phraseId: first.entry.phraseId,
    expectedTranslation: firstMeaning.translation,
    expectedContext: firstMeaning.context,
    translation: "удачная случайность",
  });
  assert.deepEqual({
    translation: revisedFirstMeaning.translation,
    context: revisedFirstMeaning.context,
  }, {
    translation: "удачная случайность",
    context: "a lucky discovery",
  });
  assert.equal(
    sqlite.prepare("SELECT count(*) AS count FROM phrases WHERE text = 'serendipity' COLLATE NOCASE").get().count,
    1,
  );

  const existing = await vocabulary.addEntry("user-a", {
    text: "run",
    translation: "управлять",
    context: "run a company",
  });
  assert.equal(existing.created, false);
  assert.equal(existing.entry.status, "learned");
  assert.deepEqual(existing.entry.meanings.map(({ translation }) => translation), [
    "бежать",
    "управлять",
  ]);
  assert.equal(
    sqlite.prepare("SELECT status FROM phrase_progress WHERE user_id = 'user-a' AND phrase_id = 'phrase-shared'").get().status,
    "learned",
  );

  const personal = existing.entry.meanings.find(({ source }) => source === "personal");
  assert.equal(
    (await vocabulary.getEntryForMeaning("user-a", personal.id)).phraseId,
    "phrase-shared",
  );
  assert.equal(await vocabulary.getEntryForMeaning("user-b", personal.id), null);
  assert.equal(await vocabulary.getEntryForMeaning("user-a", "legacy"), null);

  sqlite.exec(`
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
    VALUES (
      'user-a', 'phrase-a', 'learning_now',
      '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z'
    )
  `);
  const historicalLegacy = await vocabulary.getEntryForMeaning("user-a", "legacy:phrase-a");
  assert.deepEqual(historicalLegacy?.selectedMeaning, {
    id: "legacy:phrase-a",
    source: "legacy",
    translation: "разобраться",
    context: "figure out a problem",
  });
  assert.equal(await vocabulary.getEntryForMeaning("user-b", "legacy:phrase-a"), null);
  assert.equal(await vocabulary.getEntryForMeaning("user-a", "legacy:phrase-shared"), null);
  const updated = await vocabulary.updateMeaning("user-a", {
    meaningId: personal.id,
    phraseId: "phrase-shared",
    expectedTranslation: "управлять",
    expectedContext: "run a company",
    translation: "руководить",
    context: "run an organisation",
  });
  assert.deepEqual(
    { id: updated.id, translation: updated.translation, context: updated.context },
    { id: personal.id, translation: "руководить", context: "run an organisation" },
  );
  const preservedUpdate = await vocabulary.updateMeaning("user-a", {
    meaningId: personal.id,
    phraseId: "phrase-shared",
    expectedTranslation: "руководить",
    expectedContext: "run an organisation",
    translation: "руководить организацией",
  });
  assert.equal(preservedUpdate.context, "run an organisation");
  await assert.rejects(
    vocabulary.updateMeaning("user-b", {
      meaningId: personal.id,
      phraseId: "phrase-shared",
      expectedTranslation: "руководить организацией",
      expectedContext: "run an organisation",
      translation: "работать",
      context: "a machine runs",
    }),
    hasCode("not_found"),
  );

  await assert.rejects(
    vocabulary.updateMeaning("user-a", {
      meaningId: personal.id,
      phraseId: "phrase-shared",
      expectedTranslation: "руководить",
      expectedContext: "run an organisation",
      translation: "вести",
    }),
    hasCode("conflict"),
  );
});

test("concurrent agent retries converge on one custom vocabulary entry", async (t) => {
  const { vocabulary, sqlite } = createFixture(t);

  const [first, second] = await Promise.all([
    vocabulary.addEntry("user-a", {
      text: "concurrency",
      translation: "конкурентность",
    }),
    vocabulary.addEntry("user-a", {
      text: "CONCURRENCY",
      translation: "конкурентность",
    }),
  ]);

  assert.equal(first.entry.phraseId, second.entry.phraseId);
  assert.equal(
    sqlite.prepare(`
      SELECT count(*) AS count
      FROM phrases
      WHERE owner_id = 'user-a' AND text = 'concurrency' COLLATE NOCASE
    `).get().count,
    1,
  );
});
