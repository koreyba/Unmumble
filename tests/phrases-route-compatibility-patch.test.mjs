import assert from "node:assert/strict";
import test from "node:test";
import { createFixture, seedPhrase, seedProgress, seedMeaning } from "./helpers/phrase-data.mjs";
import { route } from "./helpers/phrase-route.mjs";

test("PATCH stores blank-preset translations per user without changing shared fields", async (t) => {
  const { sqlite } = createFixture(t);
  seedPhrase(sqlite, {
    id: "preset-run",
    text: "run",
    context: "shared catalog context",
  });
  seedProgress(sqlite, "user-a", "preset-run", "learning_now");
  seedProgress(sqlite, "user-b", "preset-run", "to_learn");

  globalThis.__phrasesRouteTranslations = ["управлять"];
  const responseA = await route.PATCH(new Request("http://local.test/api/phrases", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "preset-run", status: "learnt" }),
  }));
  assert.equal(responseA.status, 200);
  assert.deepEqual(await responseA.json().then(({ status, translation }) => ({ status, translation })), {
    status: "learnt",
    translation: "управлять",
  });

  globalThis.__phrasesRouteUser = {
    subject: "user-b",
    email: "b@example.com",
    name: "B",
  };
  globalThis.__phrasesRouteTranslations = ["бегать"];
  const responseB = await route.PATCH(new Request("http://local.test/api/phrases", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "preset-run", status: "learning_now" }),
  }));
  assert.equal(responseB.status, 200);
  assert.deepEqual(await responseB.json().then(({ status, translation }) => ({ status, translation })), {
    status: "learning_now",
    translation: "бегать",
  });

  globalThis.__phrasesRouteUser = {
    subject: "user-a",
    email: "a@example.com",
    name: "A",
  };
  globalThis.__phrasesRouteTranslations = ["не использовать"];
  const retryA = await route.PATCH(new Request("http://local.test/api/phrases", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "preset-run", status: "learnt" }),
  }));
  assert.equal(retryA.status, 200);
  assert.equal((await retryA.json()).translation, "управлять");
  assert.equal(globalThis.__phrasesRouteTranslationCalls, 2);

  assert.deepEqual({ ...sqlite.prepare(`
    SELECT translation, context, updated_at FROM phrases WHERE id = 'preset-run'
  `).get() }, {
    translation: "",
    context: "shared catalog context",
    updated_at: "2026-08-29T10:00:00.000Z",
  });
  assert.deepEqual(sqlite.prepare(`
    SELECT user_id, translation, normalized_translation
    FROM phrase_meanings WHERE phrase_id = 'preset-run'
    ORDER BY user_id
  `).all().map((row) => ({ ...row })), [
    {
      user_id: "user-a",
      translation: "управлять",
      normalized_translation: "управлять",
    },
    {
      user_id: "user-b",
      translation: "бегать",
      normalized_translation: "бегать",
    },
  ]);
  assert.deepEqual(sqlite.prepare(`
    SELECT user_id, status FROM phrase_progress
    WHERE phrase_id = 'preset-run' ORDER BY user_id
  `).all().map((row) => ({ ...row })), [
    { user_id: "user-a", status: "learnt" },
    { user_id: "user-b", status: "learning_now" },
  ]);
});

test("PATCH reuses an existing personal preset meaning without losing its context", async (t) => {
  const { sqlite } = createFixture(t);
  seedPhrase(sqlite, {
    id: "preset-break-even",
    text: "break even",
    context: "shared catalog context",
  });
  seedProgress(sqlite, "user-a", "preset-break-even", "learning_now");
  seedMeaning(sqlite, {
    id: "meaning-a",
    userId: "user-a",
    phraseId: "preset-break-even",
    translation: "окупаться",
    context: "cover the costs",
  });
  globalThis.__phrasesRouteTranslations = ["не использовать"];

  const response = await route.PATCH(new Request("http://local.test/api/phrases", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "preset-break-even", status: "to_learn" }),
  }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json().then(({ status, translation }) => ({ status, translation })), {
    status: "to_learn",
    translation: "окупаться",
  });
  assert.equal(globalThis.__phrasesRouteTranslationCalls, 0);
  assert.deepEqual({ ...sqlite.prepare(`
    SELECT translation, context FROM phrases WHERE id = 'preset-break-even'
  `).get() }, {
    translation: "",
    context: "shared catalog context",
  });
  assert.deepEqual({ ...sqlite.prepare(`
    SELECT translation, context FROM phrase_meanings WHERE id = 'meaning-a'
  `).get() }, {
    translation: "окупаться",
    context: "cover the costs",
  });
});

test("PATCH commits preset meaning and status atomically", async (t) => {
  const { database, sqlite } = createFixture(t);
  seedPhrase(sqlite, { id: "preset-run", text: "run" });
  seedProgress(sqlite, "user-a", "preset-run", "to_learn");
  globalThis.__phrasesRouteTranslations = ["управлять"];
  database.faults.failAtBatchIndex(1);

  const response = await route.PATCH(new Request("http://local.test/api/phrases", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "preset-run", status: "learnt" }),
  }));

  assert.equal(response.status, 500);
  assert.equal(sqlite.prepare(`
    SELECT count(*) AS count FROM phrase_meanings
    WHERE user_id = 'user-a' AND phrase_id = 'preset-run'
  `).get().count, 0);
  assert.equal(sqlite.prepare(`
    SELECT status FROM phrase_progress
    WHERE user_id = 'user-a' AND phrase_id = 'preset-run'
  `).get().status, "to_learn");
});

test("PATCH stores an owned custom translation personally and rejects a foreign custom phrase", async (t) => {
  const { sqlite } = createFixture(t);
  seedPhrase(sqlite, {
    id: "custom-a",
    text: "break even",
    context: "owned context",
    sourceType: "custom",
    ownerId: "user-a",
  });
  seedPhrase(sqlite, {
    id: "custom-b",
    text: "run a company",
    context: "foreign context",
    sourceType: "custom",
    ownerId: "user-b",
  });
  seedProgress(sqlite, "user-a", "custom-a", "learnt");
  seedProgress(sqlite, "user-b", "custom-b", "learning_now");
  globalThis.__phrasesRouteTranslations = ["окупаться"];

  const first = await route.PATCH(new Request("http://local.test/api/phrases", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "custom-a", status: "learning_now" }),
  }));
  assert.equal(first.status, 200);
  assert.equal((await first.json()).translation, "окупаться");
  globalThis.__phrasesRouteTranslations = ["не использовать"];
  const retry = await route.PATCH(new Request("http://local.test/api/phrases", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "custom-a", status: "to_learn" }),
  }));
  assert.equal(retry.status, 200);
  assert.equal(globalThis.__phrasesRouteTranslationCalls, 1);

  const foreign = await route.PATCH(new Request("http://local.test/api/phrases", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "custom-b", status: "learnt" }),
  }));
  assert.equal(foreign.status, 404);
  assert.deepEqual(sqlite.prepare(`
    SELECT id, translation, context
    FROM phrases WHERE id IN ('custom-a', 'custom-b') ORDER BY id
  `).all().map((row) => ({ ...row })), [
    {
      id: "custom-a",
      translation: "",
      context: "owned context",
    },
    {
      id: "custom-b",
      translation: "",
      context: "foreign context",
    },
  ]);
  assert.deepEqual({ ...sqlite.prepare(`
    SELECT user_id, phrase_id, translation, context FROM phrase_meanings
    WHERE phrase_id IN ('custom-a', 'custom-b')
  `).get() }, {
    user_id: "user-a",
    phrase_id: "custom-a",
    translation: "окупаться",
    context: "owned context",
  });
  assert.deepEqual(sqlite.prepare(`
    SELECT user_id, phrase_id, status FROM phrase_progress
    WHERE phrase_id IN ('custom-a', 'custom-b') ORDER BY phrase_id
  `).all().map((row) => ({ ...row })), [
    { user_id: "user-a", phrase_id: "custom-a", status: "to_learn" },
    { user_id: "user-b", phrase_id: "custom-b", status: "learning_now" },
  ]);
});
