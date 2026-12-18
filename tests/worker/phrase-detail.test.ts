/// <reference types="@cloudflare/vitest-plugin/types" />
import { env } from "cloudflare:workers";
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { beforeAll, beforeEach, expect, it } from "vitest";
import { editPracticePhrase, readPracticePhrase } from "../../lib/vocabulary/edit-practice-phrase";
import { readPhraseDetail } from "../../lib/vocabulary/phrase-detail";
import { createVocabularyRepository } from "../../lib/vocabulary/repository";

const db = env.DB;
const createdAt = "2026-12-01T10:00:00.000Z";

beforeAll(async () => {
  await applyD1Migrations(db, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
  await db.prepare("INSERT INTO users (id, created_at, updated_at) VALUES ('alice', 0, 0), ('bob', 0, 0)").run();
});

beforeEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM phrases WHERE id IN ('shared', 'custom', 'empty')"),
    db.prepare(`
      INSERT INTO phrases (id, text, pattern, source_type, owner_id, translation, context, created_at, updated_at)
      VALUES ('shared', 'Shared phrase', '', 'preset', NULL, 'shared translation', 'shared context', 0, 0),
             ('custom', 'My phrase', '', 'custom', 'alice', 'original', 'old context', 0, 0),
             ('empty', 'No translation', '', 'custom', 'alice', '', 'context only', 0, 0)
    `),
    db.prepare(`
      INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
      VALUES ('alice', 'shared', 'learning_now', 0, 0), ('alice', 'custom', 'learned', 0, 0),
             ('alice', 'empty', 'to_learn', 0, 0)
    `),
  ]);
});

function meaning(id: string, user = "alice", phrase = "shared", time = createdAt) {
  return db.prepare(`
    INSERT INTO phrase_meanings (id, user_id, phrase_id, translation, normalized_translation, context, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(id, user, phrase, "translation " + id, "translation " + id, "context " + id, time, time);
}

it("requires active progress and ownership, including after removal and physical deletion", async () => {
  expect(await readPhraseDetail(db, "bob", { phraseId: "shared" })).toBeNull();
  await db.prepare(`
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
    VALUES ('bob', 'custom', 'learnt', 0, 0)
  `).run();
  expect(await readPhraseDetail(db, "bob", { phraseId: "custom" })).toBeNull();
  await db.prepare("UPDATE phrase_progress SET status = 'pick' WHERE phrase_id = 'shared'").run();
  expect(await readPhraseDetail(db, "alice", { phraseId: "shared" })).toBeNull();
  await db.prepare("DELETE FROM phrases WHERE id = 'custom'").run();
  expect(await readPhraseDetail(db, "alice", { phraseId: "custom" })).toBeNull();
  expect(await readPhraseDetail(db, "alice", { phraseId: "missing" })).toBeNull();
});

it("returns active catalog analysis and counts only the learner's visible examples without their contents", async () => {
  await db.batch([
    db.prepare(`
      INSERT INTO catalog_phrase_analysis (phrase_id, kind, rank, pattern, ipa, search_query, alternate_query)
      VALUES ('shared', 'stack', 8, 'pattern', 'ʃ', 'search', 'alt')
    `),
    db.prepare(`
      INSERT INTO phrase_mechanisms (phrase_id, mechanism, display_order)
      VALUES ('shared', 'elision', 2), ('shared', 'linking', 1)
    `),
    db.prepare(`
      INSERT INTO phrase_examples (id, user_id, phrase_id, provider, external_id, query, caption, created_at)
      VALUES ('one', 'alice', 'shared', 'tatoeba', '1', 'query', 'private sentence', 0),
             ('two', 'alice', 'shared', 'youglish', '2', 'query', 'private video', 0),
             ('three', 'bob', 'shared', 'tatoeba', '3', 'query', 'bob only', 0),
             ('four', 'alice', 'custom', 'tatoeba', '4', 'query', 'other phrase', 0),
             ('five', 'alice', 'shared', 'tatoeba', '5', '', 'no query', 0),
             ('six', 'alice', 'shared', 'youglish', '', 'query', 'no external ID', 0)
    `),
  ]);
  expect(await readPhraseDetail(db, "alice", { phraseId: "shared" })).toEqual({
    phraseId: "shared", text: "Shared phrase", category: "learning", sourceType: "preset",
    addedAt: "0", updatedAt: "0",
    analysis: { kind: "stack", rank: 8, pattern: "pattern", ipa: "ʃ", searchQuery: "search",
      alternateQuery: "alt", mechanisms: ["linking", "elision"] },
    activeMeaningId: "legacy", translation: "shared translation", context: "shared context",
    activeVersion: expect.any(String),
    meaningCount: 1, meanings: [{ id: "legacy", source: "legacy", translation: "shared translation", context: "shared context",
      version: expect.any(String) }],
    exampleCount: 2, nextCursor: null,
  });
  await db.prepare("UPDATE catalog_phrase_analysis SET active = 0 WHERE phrase_id = 'shared'").run();
  expect((await readPhraseDetail(db, "alice", { phraseId: "shared" }))?.analysis).toBeNull();
});

it("uses the Practice selection and preserves a manual clear despite other personal and shared meanings", async () => {
  const phraseId = "shared";
  await db.batch([
    meaning("a"), meaning("b"), meaning("other", "bob"),
    db.prepare(`
      INSERT INTO phrase_progress (user_id, phrase_id, status, practice_meaning_id, created_at, updated_at)
      VALUES ('bob', 'shared', 'learnt', 'a', 0, 0)
    `),
  ]);
  expect(await readPhraseDetail(db, "alice", { phraseId })).toMatchObject({
    activeMeaningId: "a", translation: "translation a", context: "context a",
  });
  await db.prepare("UPDATE phrase_progress SET practice_meaning_id = 'b' WHERE user_id = 'alice' AND phrase_id = 'shared'").run();
  const first = await readPhraseDetail(db, "alice", { phraseId, limit: 1 });
  expect(first).toMatchObject({
    activeMeaningId: "b", translation: "translation b", context: "context b", meaningCount: 3,
    meanings: [{ id: "legacy" }], nextCursor: { phraseId, createdAt, meaningId: "a" },
  });
  expect(await readPhraseDetail(db, "bob", { phraseId })).toMatchObject({
    category: "learned", activeMeaningId: "legacy", translation: "shared translation", context: "shared context",
    meaningCount: 2, meanings: [{ id: "legacy" }, { id: "other" }],
  });
  expect(await readPhraseDetail(db, "bob", { phraseId, cursor: first!.nextCursor })).toMatchObject({
    activeMeaningId: "legacy", meaningCount: 2, meanings: [{ id: "other" }], nextCursor: null,
  });
  const current = await readPracticePhrase(db, "alice", phraseId);
  await editPracticePhrase(db, "alice", current!, { text: current!.text, translation: "" });
  expect(await readPhraseDetail(db, "alice", { phraseId })).toMatchObject({
    activeMeaningId: null, translation: "", context: "shared context", meaningCount: 2,
    meanings: [{ id: "legacy" }, { id: "a" }],
  });
  expect(await readPracticePhrase(db, "alice", phraseId)).toMatchObject({ practice_meaning_id: "", translation: "" });
});

it("returns editable custom legacy and personal IDs even when the first page contains only legacy", async () => {
  const phraseId = "custom";
  await meaning("personal", "alice", phraseId).run();
  const first = await readPhraseDetail(db, "alice", { phraseId, limit: 1 });
  expect(first).toMatchObject({
    category: "learned", sourceType: "custom", analysis: null, activeMeaningId: "legacy:custom",
    translation: "original", context: "old context", meaningCount: 2,
    meanings: [{ id: "legacy:custom", source: "legacy", translation: "original", context: "old context" }],
    nextCursor: { phraseId, createdAt, meaningId: "personal" },
  });
  const second = await readPhraseDetail(db, "alice", { phraseId, limit: 1, cursor: first!.nextCursor });
  expect(second).toMatchObject({
    meaningCount: 2, nextCursor: null, activeMeaningId: "legacy:custom",
    meanings: [{ id: "personal", source: "personal", translation: "translation personal", context: "context personal" }],
  });
  const repo = createVocabularyRepository(db);
  for (const { id, source, translation, context } of [...first!.meanings, ...second!.meanings]) {
    const item = { id, source, translation, context };
    expect(await repo.getEntryForMeaning("alice", item.id)).toMatchObject({ phraseId, selectedMeaning: item });
  }
  expect(await readPhraseDetail(db, "alice", { phraseId: "shared", cursor: first!.nextCursor })).toBeNull();
});

it("paginates through the 51st personal meaning in creation and ID order with a maximum of 20", async () => {
  const phraseId = "empty";
  expect(await readPhraseDetail(db, "alice", { phraseId })).toMatchObject({
    category: "to_learn", activeMeaningId: null, translation: "", context: "context only",
    meaningCount: 0, meanings: [], nextCursor: null, exampleCount: 0,
  });
  const ids = Array.from({ length: 51 }, (_, index) => "m" + String(index + 1).padStart(2, "0"));
  await db.batch(ids.map(id => meaning(id, "alice", phraseId)).reverse());
  const first = await readPhraseDetail(db, "alice", { phraseId, limit: 100 });
  expect(first).toMatchObject({
    activeMeaningId: "m01", translation: "translation m01", context: "context m01", meaningCount: 51,
    nextCursor: { phraseId, createdAt, meaningId: "m21" },
  });
  // An earlier insertion must not shift later pages.
  await meaning("z", "alice", phraseId, "2026-11-30T00:00:00.000Z").run();
  const second = await readPhraseDetail(db, "alice", { phraseId, cursor: first!.nextCursor });
  const third = await readPhraseDetail(db, "alice", { phraseId, cursor: second!.nextCursor });
  expect(second).toMatchObject({ meaningCount: 52, nextCursor: { phraseId, createdAt, meaningId: "m41" } });
  expect(third).toMatchObject({ meaningCount: 52, nextCursor: null });
  expect([first!, second!, third!].flatMap(page => page.meanings.map(item => item.id))).toEqual(ids);
});
