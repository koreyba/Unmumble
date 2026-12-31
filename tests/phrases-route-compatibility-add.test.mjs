import assert from "node:assert/strict";
import test from "node:test";
import { createFixture, seedPhrase, seedProgress, seedMeaning } from "./helpers/phrase-data.mjs";
import { route, practicePhrase } from "./helpers/phrase-route.mjs";

test("POST reuses a personal fallback, preserves status, and does not create retry duplicates", async (t) => {
  const { sqlite } = createFixture(t);
  seedPhrase(sqlite, { id: "preset-run", text: "run" });
  seedProgress(sqlite, "user-a", "preset-run", "learnt");
  seedMeaning(sqlite, {
    id: "meaning-a",
    userId: "user-a",
    phraseId: "preset-run",
    translation: "управлять",
    context: "run a company",
  });
  globalThis.__phrasesRouteTranslations = ["запустить"];

  const response = await route.POST(new Request("http://local.test/api/phrases", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "RUN" }),
  }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json().then(({ id, status, translation, context, created }) => ({
    id,
    status,
    translation,
    context,
    created,
  })), {
    id: "preset-run",
    status: "learnt",
    translation: "управлять",
    context: "run a company",
    created: false,
  });
  assert.equal(globalThis.__phrasesRouteTranslationCalls, 0);
  assert.equal(sqlite.prepare(`
    SELECT count(*) AS count FROM phrase_meanings
    WHERE user_id = 'user-a' AND phrase_id = 'preset-run'
  `).get().count, 1);
});

test("another translation gets independent progress without changing the saved preset", async (t) => {
  const { sqlite } = createFixture(t);
  seedPhrase(sqlite, { id: "preset-run", text: "run", translation: "бежать", context: "run daily" });
  seedProgress(sqlite, "user-a", "preset-run", "learning_now");
  const save = async (translation, context) => route.POST(new Request("http://local.test/api/phrases", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "run", translation, context }),
  }));
  const first = await save("управлять, руководить", "run a company");
  assert.equal(first.status, 201);
  const card = await first.json();
  assert.notEqual(card.id, "preset-run");
  assert.equal(card.status, "to_learn");
  for (const translation of ["УПРАВЛЯТЬ", "руководить, управлять"]) {
    const response = await save(translation, "run an agency");
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ...card, created: false });
  }
  assert.equal((await save("запускать", "run an app")).status, 201);
  assert.deepEqual({ ...sqlite.prepare(`
    SELECT translation, context, updated_at FROM phrases WHERE id = 'preset-run'
  `).get() }, { translation: "бежать", context: "run daily", updated_at: "2026-08-29T10:00:00.000Z" });
  assert.equal((await practicePhrase("preset-run")).status, "learning_now");
  assert.equal(sqlite.prepare("SELECT count(*) n FROM phrase_meanings WHERE user_id = 'user-a'").get().n, 2);
});

test("POST ignores another owner's custom phrase and creates one owner-scoped entry", async (t) => {
  const { sqlite } = createFixture(t);
  seedPhrase(sqlite, {
    id: "private-b",
    text: "break even",
    translation: "чужой перевод",
    sourceType: "custom",
    ownerId: "user-b",
  });
  seedProgress(sqlite, "user-b", "private-b", "learnt");

  const first = await route.POST(new Request("http://local.test/api/phrases", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "break even", translation: "окупаться" }),
  }));
  assert.equal(first.status, 201);
  const firstPayload = await first.json();
  assert.notEqual(firstPayload.id, "private-b");
  assert.equal(firstPayload.status, "to_learn");

  const retry = await route.POST(new Request("http://local.test/api/phrases", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text: "BREAK EVEN", translation: "ОКУПАТЬСЯ" }),
  }));
  assert.equal(retry.status, 200);
  assert.equal((await retry.json()).id, firstPayload.id);
  assert.deepEqual(sqlite.prepare(`
    SELECT owner_id, count(*) AS count
    FROM phrases WHERE text = 'break even' COLLATE NOCASE
    GROUP BY owner_id ORDER BY owner_id
  `).all().map((row) => ({ ...row })), [
    { owner_id: "user-a", count: 1 },
    { owner_id: "user-b", count: 1 },
  ]);
});
