import assert from "node:assert/strict";
import test from "node:test";
import { createFixture, hasCode } from "./helpers/learner-repositories.mjs";

test("recent and searched vocabulary stay owner-scoped and include saved meanings", async (t) => {
  const { vocabulary, sqlite } = createFixture(t);
  sqlite.exec(`
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
    VALUES ('user-a', 'phrase-a', 'to_learn',
      '2026-08-29T10:30:00.000Z', '2026-08-29T10:30:00.000Z');
  `);
  await vocabulary.addMeaning("user-a", {
    phraseId: "phrase-shared",
    translation: "управлять",
    context: "run a company",
  });

  const recent = await vocabulary.listRecent("user-a", 2);
  assert.deepEqual(recent.map(({ text, status }) => ({ text, status })), [
    { text: "figure out", status: "to_learn" },
    { text: "run", status: "learned" },
  ]);
  assert.deepEqual(recent[1].meanings.map(({ translation }) => translation), [
    "бежать",
    "управлять",
  ]);

  const searched = await searchEntries(vocabulary, "user-a", "RUN", 5);
  assert.deepEqual(searched.map(({ phraseId, text }) => ({ phraseId, text })), [
    { phraseId: "phrase-shared", text: "run" },
  ]);
  assert.deepEqual(
    (await searchEntries(vocabulary, "user-a", "управлять", 5)).map(({ phraseId, text }) => ({
      phraseId,
      text,
    })),
    [{ phraseId: "phrase-shared", text: "run" }],
  );
  assert.deepEqual(
    (await searchEntries(vocabulary, "user-a", "УПРАВЛЯТЬ", 5)).map(({ phraseId, text }) => ({
      phraseId,
      text,
    })),
    [{ phraseId: "phrase-shared", text: "run" }],
  );
  assert.deepEqual(
    (await searchEntries(vocabulary, "user-a", "разобраться", 5)).map(({ phraseId, text }) => ({
      phraseId,
      text,
    })),
    [{ phraseId: "phrase-a", text: "figure out" }],
  );
  assert.equal((await searchEntries(vocabulary, "user-b", "управлять", 5)).length, 0);
  assert.equal((await searchEntries(vocabulary, "user-a", "get away", 5)).length, 0);
});

async function searchEntries(vocabulary, userId, query, limit) {
  return (await vocabulary.searchPage(userId, { query, limit })).entries;
}

test("vocabulary search pages retain relevance across ties, timestamp formats and category filters", async (t) => {
  const { vocabulary, sqlite } = createFixture(t);
  sqlite.exec(`
    WITH sample (id, text, source_type, owner_id, translation) AS (VALUES
      ('exact', 'go running', 'custom', 'user-a', 'run'),
      ('partial-a', 'a run', 'custom', 'user-a', ''),
      ('partial-b', 'b run', 'custom', 'user-a', ''),
      ('newest', 'morning run', 'custom', 'user-a', ''),
      ('unsaved', 'evening run', 'preset', NULL, ''))
    INSERT INTO phrases (id, text, source_type, owner_id, translation, pattern, created_at, updated_at)
      SELECT *, '', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP FROM sample;
    WITH saved (user_id, phrase_id, status, created_at) AS (VALUES
      ('user-a', 'exact', 'learnt', '2026-08-29 08:00:00'),
      ('user-a', 'partial-a', 'learnt', '2026-08-29T14:00:00Z'),
      ('user-a', 'partial-b', 'learned', '2026-08-29 14:00:00'),
      ('user-a', 'newest', 'to_learn', '2026-08-29 15:00:00'),
      ('user-a', 'unsaved', 'pick', '2026-08-29 16:00:00'))
    INSERT INTO phrase_progress (user_id, phrase_id, status, created_at, updated_at)
      SELECT *, created_at FROM saved;
  `);
  const ids = (entries) => entries.map(({ phraseId }) => phraseId);
  assert.deepEqual(ids(await searchEntries(vocabulary, "user-a", "RUN")),
    ["phrase-shared", "exact", "newest", "partial-b", "partial-a"]);
  const input = { query: "RUN", category: "learned", limit: 1 };
  let page = await vocabulary.searchPage("user-a", input);
  for (const id of ["phrase-shared", "exact", "partial-b"]) {
    assert.deepEqual(ids(page.entries), [id]);
    assert.equal(page.hasMore, true);
    const cursor = page.nextCursor;
    for (const change of [{ query: "walk" }, { category: "learning" }, { cursor: { ...cursor, rank: -1 } }]) {
      await assert.rejects(vocabulary.searchPage("user-a", { ...input, cursor, ...change }), hasCode("invalid_target"));
    }
    page = await vocabulary.searchPage("user-a", { ...input, cursor });
  }
  assert.deepEqual(ids(page.entries), ["partial-a"]);
  assert.equal(page.hasMore, false);
  assert.equal(page.nextCursor, null);
});

test("vocabulary search handles 240 literal characters in phrases and legacy or personal translations", async (t) => {
  const { vocabulary, sqlite } = createFixture(t);

  const text = "A".repeat(239) + "b";
  const legacy = "б".repeat(239) + "я";
  const literal = "%_\\".repeat(80);
  sqlite.prepare("UPDATE phrases SET text = ?, translation = ? WHERE id = 'phrase-shared'")
    .run(text, legacy);
  await vocabulary.addMeaning("user-a", { phraseId: "phrase-shared", translation: `до ${literal} после` });

  for (const query of [text.toLowerCase(), legacy, literal]) {
    const results = await searchEntries(vocabulary, "user-a", query);
    assert.deepEqual(results.map(entry => entry.phraseId), ["phrase-shared"]);
    assert.deepEqual(await searchEntries(vocabulary, "user-a", query.slice(0, -1) + "x"), []);
  }
  assert.deepEqual(await searchEntries(vocabulary, "user-a", "%".repeat(240)), []);
  assert.deepEqual(await searchEntries(vocabulary, "user-b", literal), []);
  assert.deepEqual(await searchEntries(vocabulary, "user-a", "о " + literal), []);
});
