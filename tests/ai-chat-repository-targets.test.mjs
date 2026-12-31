import assert from "node:assert/strict";
import test from "node:test";
import * as repositoryModule from "../lib/ai-chat/repository.ts";
import { createFixture, hasCode } from "./helpers/learner-repositories.mjs";

test("replacing current targets validates visibility, ownership, limits, and snapshots before mutation", async (t) => {
  const { repository, sqlite, vocabulary } = createFixture(t);
  const selected = await vocabulary.addMeaning("user-a", {
    phraseId: "phrase-shared",
    translation: "управлять",
    context: "run a company",
  });
  const foreignMeaning = await vocabulary.addMeaning("user-b", {
    phraseId: "phrase-shared",
    translation: "работать",
    context: "a machine runs",
  });
  const chat = await repository.createChat("user-a", {
    targets: [{ source: "saved", phraseId: "phrase-shared", meaningMode: "all_saved" }],
  });
  assert.deepEqual(chat.targets[0].knownMeanings.map((meaning) => meaning.translation), [
    "бежать",
    "управлять",
  ]);

  const current = await repository.replacePracticeItems("user-a", chat.id, [
    {
      source: "saved",
      phraseId: "phrase-shared",
      meaningMode: "selected",
      selectedMeaningId: selected.id,
    },
    { source: "ad_hoc", text: "break even", meaningMode: "explore" },
  ]);
  assert.deepEqual(current.map((target) => ({
    text: target.text,
    meaningMode: target.meaningMode,
    selected: target.selectedMeaning?.translation || null,
  })), [
    { text: "run", meaningMode: "selected", selected: "управлять" },
    { text: "break even", meaningMode: "explore", selected: null },
  ]);

  sqlite.prepare("UPDATE phrase_meanings SET translation = 'руководить' WHERE id = ?").run(selected.id);
  let restored = await repository.getCurrentPracticeItems("user-a", chat.id);
  assert.equal(restored[0].selectedMeaning.translation, "управлять");
  sqlite.prepare("DELETE FROM phrase_meanings WHERE id = ?").run(selected.id);
  restored = await repository.getCurrentPracticeItems("user-a", chat.id);
  assert.equal(restored[0].selectedMeaningId, null);
  assert.equal(restored[0].selectedMeaning.translation, "управлять");
  assert.equal(restored[0].selectedMeaning.source, "personal");

  for (const invalidTargets of [
    [{ source: "saved", phraseId: "phrase-b", meaningMode: "all_saved" }],
    [{
      source: "saved",
      phraseId: "phrase-shared",
      meaningMode: "selected",
      selectedMeaningId: foreignMeaning.id,
    }],
  ]) {
    await assert.rejects(
      repository.replacePracticeItems("user-a", chat.id, invalidTargets),
      hasCode("invalid_target"),
    );
    assert.deepEqual(
      (await repository.getCurrentPracticeItems("user-a", chat.id)).map((target) => target.text),
      ["run", "break even"],
    );
  }

  await assert.rejects(
    repository.replacePracticeItems(
      "user-a",
      chat.id,
      Array.from({ length: 13 }, (_, index) => ({
        source: "ad_hoc",
        text: `target ${index}`,
        meaningMode: "all_saved",
      })),
    ),
    hasCode("target_limit"),
  );
  await assert.rejects(
    repository.replacePracticeItems("user-b", chat.id, []),
    hasCode("not_found"),
  );
});

test("practice-item persistence reads bound all-saved meanings and fetch only the selected meaning", async (t) => {
  const { database, repository, sqlite } = createFixture(t);
  const insertMeaning = sqlite.prepare(`
    INSERT INTO phrase_meanings (
      id, user_id, phrase_id, translation, normalized_translation, context,
      created_at, updated_at
    ) VALUES (?, 'user-a', 'phrase-shared', ?, ?, ?, ?, ?)
  `);
  for (let index = 0; index < 20; index += 1) {
    const timestamp = `2026-08-29T10:01:${String(index).padStart(2, "0")}.000Z`;
    insertMeaning.run(
      `bounded-meaning-${index}`,
      `meaning ${index}`,
      `meaning ${index}`,
      `context ${index}`,
      timestamp,
      timestamp,
    );
  }

  const allSaved = await repository.createChat("user-a", {
    targets: [{ source: "saved", phraseId: "phrase-shared", meaningMode: "all_saved" }],
  });
  assert.equal(allSaved.targets[0].knownMeanings.length, 12);
  assert.deepEqual(
    allSaved.targets[0].knownMeanings.map(({ id }) => id),
    ["legacy", ...Array.from({ length: 11 }, (_, index) => `bounded-meaning-${index}`)],
  );
  assert.equal(database.metrics.lastRowCount("items.id AS item_id"), 11);

  const selected = await repository.createChat("user-a", {
    targets: [{
      source: "saved",
      phraseId: "phrase-shared",
      meaningMode: "selected",
      selectedMeaningId: "bounded-meaning-17",
    }],
  });
  assert.equal(selected.targets[0].selectedMeaning.id, "bounded-meaning-17");
  assert.equal(selected.targets[0].selectedMeaning.context, "context 17");
  assert.equal(database.metrics.lastRowCount("items.id AS item_id"), 1);
});

test("selected meaning accepts the explicit legacy sentinel without creating a personal row", async (t) => {
  const { repository, sqlite } = createFixture(t);
  assert.equal(repositoryModule.AI_CHAT_LEGACY_MEANING_ID, "legacy");

  const chat = await repository.createChat("user-a", {
    targets: [{
      source: "saved",
      phraseId: "phrase-shared",
      meaningMode: "selected",
      selectedMeaningId: "legacy",
    }],
  });
  assert.equal(chat.targets[0].selectedMeaningId, null);
  assert.equal(chat.targets[0].selectedMeaningSnapshot, "бежать");
  assert.deepEqual(chat.targets[0].selectedMeaning, {
    id: "legacy",
    source: "legacy",
    translation: "бежать",
    context: "run every morning",
  });
  assert.equal(sqlite.prepare("SELECT count(*) AS count FROM phrase_meanings").get().count, 0);

  sqlite.exec(`
    INSERT INTO phrases (
      id, text, pattern, translation, context, source_type, owner_id, status, created_at, updated_at
    ) VALUES (
      'phrase-empty', 'set aside', '', '', '', 'custom', 'user-a', 'pick',
      '2026-08-29T10:00:00.000Z', '2026-08-29T10:00:00.000Z'
    );
  `);
  await assert.rejects(
    repository.replacePracticeItems("user-a", chat.id, [{
      source: "saved",
      phraseId: "phrase-empty",
      meaningMode: "selected",
      selectedMeaningId: "legacy",
    }]),
    hasCode("invalid_target"),
  );
  assert.equal((await repository.getCurrentPracticeItems("user-a", chat.id))[0].selectedMeaningSnapshot, "бежать");
});
