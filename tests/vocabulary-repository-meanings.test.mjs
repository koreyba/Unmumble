import assert from "node:assert/strict";
import test from "node:test";
import * as vocabularyModule from "../lib/vocabulary/repository.ts";
import { createFixture, hasCode } from "./helpers/learner-repositories.mjs";

test("meaning fallback and personal meanings stay owner-scoped and status-neutral", async (t) => {
  const { vocabulary, sqlite } = createFixture(t);

  assert.deepEqual(await vocabulary.listMeanings("user-a", "phrase-shared"), {
    phraseId: "phrase-shared",
    text: "run",
    meanings: [{
      id: "legacy",
      source: "legacy",
      translation: "бежать",
      context: "run every morning",
    }],
    meaningCount: 1,
    meaningsTruncated: false,
  });

  const created = await vocabulary.addMeaning("user-a", {
    phraseId: "phrase-shared",
    translation: "управлять",
    context: "run a company",
  });
  const deduped = await vocabulary.addMeaning("user-a", {
    phraseId: "phrase-shared",
    translation: "  УПРАВЛЯТЬ  ",
    context: "run an organization",
  });
  const preserved = await vocabulary.addMeaning("user-a", {
    phraseId: "phrase-shared",
    translation: "управлять",
  });
  assert.equal(deduped.id, created.id);
  assert.equal(preserved.context, "run an organization");
  assert.equal(sqlite.prepare("SELECT count(*) AS count FROM phrase_meanings").get().count, 1);
  assert.equal(
    sqlite.prepare("SELECT status FROM phrase_progress WHERE user_id = 'user-a' AND phrase_id = 'phrase-shared'").get().status,
    "learned",
  );

  const contextOnly = await vocabulary.addEntry("user-a", {
    text: "edge case",
    context: "an existing context",
  });
  const filledLater = await vocabulary.addEntry("user-a", {
    text: "edge case",
    translation: "пограничный случай",
  });
  assert.equal(filledLater.entry.phraseId, contextOnly.entry.phraseId);
  assert.equal(filledLater.entry.meanings[0].context, "an existing context");

  const owned = await vocabulary.listMeanings("user-a", "phrase-shared");
  assert.deepEqual(owned.meanings.map(({ source, translation, context }) => ({ source, translation, context })), [
    { source: "legacy", translation: "бежать", context: "run every morning" },
    { source: "personal", translation: "управлять", context: "run an organization" },
  ]);
  assert.equal((await vocabulary.listMeanings("user-b", "phrase-shared")).meanings.length, 1);
  await assert.rejects(
    vocabulary.addMeaning("user-a", {
      phraseId: "phrase-b",
      translation: "уйти",
      context: "",
    }),
    hasCode("not_found"),
  );
  assert.equal(await vocabulary.listMeanings("user-a", "phrase-b"), null);
});

test("meaning lists are owner-scoped, bounded, and disclose truncation", async (t) => {
  const { vocabulary } = createFixture(t);
  for (let index = 0; index < vocabularyModule.VOCABULARY_LIMITS.meaningList + 2; index += 1) {
    await vocabulary.addMeaning("user-a", {
      phraseId: "phrase-shared",
      translation: `значение ${index}`,
    });
  }

  const result = await vocabulary.listMeanings("user-a", "phrase-shared");
  assert.equal(result.meanings.length, vocabularyModule.VOCABULARY_LIMITS.meaningList + 1);
  assert.equal(result.meaningCount, vocabularyModule.VOCABULARY_LIMITS.meaningList + 3);
  assert.equal(result.meaningsTruncated, true);
  assert.equal(result.meanings[0].source, "legacy");
});

test("provider-facing vocabulary reads bound meanings at the D1 query", async (t) => {
  const { vocabulary } = createFixture(t);
  for (let index = 0; index < 12; index += 1) {
    await vocabulary.addMeaning("user-a", {
      phraseId: "phrase-shared",
      translation: `значение ${index}`,
      context: `context ${index}`,
    });
  }

  const [entry] = await vocabulary.listRecent("user-a", 1);
  assert.equal(entry.meaningCount, 13);
  assert.equal(entry.meanings.length, 8);
  assert.equal(entry.meanings[0].source, "legacy");
  assert.equal(entry.meanings.filter(({ source }) => source === "personal").length, 7);
});
