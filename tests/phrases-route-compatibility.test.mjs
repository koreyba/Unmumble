import assert from "node:assert/strict";
import test from "node:test";
import { createFixture, seedPhrase, seedProgress, seedMeaning } from "./helpers/phrase-data.mjs";
import { compileRoute, route } from "./helpers/phrase-route.mjs";

test("GET uses the current user's first personal meaning for an untranslated preset", async (t) => {
  const { sqlite } = createFixture(t);
  seedPhrase(sqlite, { id: "preset-run", text: "run" });
  seedPhrase(sqlite, {
    id: "private-b",
    text: "private phrase",
    sourceType: "custom",
    ownerId: "user-b",
  });
  seedProgress(sqlite, "user-a", "preset-run", "learning_now");
  seedProgress(sqlite, "user-b", "preset-run", "to_learn");
  seedProgress(sqlite, "user-b", "private-b", "to_learn");
  seedMeaning(sqlite, {
    id: "meaning-a",
    userId: "user-a",
    phraseId: "preset-run",
    translation: "управлять",
    context: "run a company",
  });
  seedMeaning(sqlite, {
    id: "meaning-b",
    userId: "user-b",
    phraseId: "preset-run",
    translation: "бегать",
    context: "run every morning",
  });

  const response = await route.GET(new Request("http://local.test/api/phrases"));
  assert.equal(response.status, 200);
  const payload = await response.json();
  const phrase = payload.phrases.find((item) => item.id === "preset-run");
  assert.deepEqual({
    translation: phrase.translation,
    context: phrase.context,
    status: phrase.status,
  }, {
    translation: "управлять",
    context: "run a company",
    status: "learning_now",
  });
  assert.equal(payload.phrases.some((item) => item.id === "private-b"), false);
});

test("Practice reloads the time the current user moved a phrase, even for an old catalog entry", async (t) => {
  const { sqlite } = createFixture(t);
  seedPhrase(sqlite, { id: "preset-run", text: "run", translation: "бежать" });
  seedProgress(sqlite, "user-a", "preset-run", "learning_now");
  seedProgress(sqlite, "user-b", "preset-run", "learnt");
  const url = "http://local.test/api/phrases";
  const response = await route.PATCH(new Request(url, {
    method: "PATCH",
    body: JSON.stringify({ id: "preset-run", status: "learnt" }),
  }));
  assert.equal(response.status, 200);
  const moved = await response.json();
  const { phrases } = await (await route.GET(new Request(url))).json();
  const phrase = phrases.find((item) => item.id === "preset-run");
  assert.equal(phrase.updated_at, moved.updated_at);
  assert.equal(phrase.created_at, "2026-08-29T10:00:00.000Z");
});

test("extension lookup is read-only, scoped, translation aware, and never returns the vocabulary", async (t) => {
  const { sqlite } = createFixture(t);
  const lookup = await compileRoute("app/api/phrases/lookup/route.ts");
  const query = (translation, text = "  RUN ") => lookup.POST(new Request("http://local.test/api/phrases/lookup", {
    method: "POST", body: JSON.stringify({ text, translation }),
  }));
  seedPhrase(sqlite, { id: "run", text: "run", translation: "управлять, руководить" });
  seedProgress(sqlite, "user-a", "run", "learnt");
  seedProgress(sqlite, "user-b", "run", "pick");
  const writes = sqlite.prepare("SELECT total_changes() n").get().n;
  for (const [translation, match] of [
    ["руководить", "saved"], ["руководить, управлять", "saved"], ["управлять, вести", "partial"], ["бегать", "none"],
  ]) {
    const response = await query(translation);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control"), /no-store/);
    assert.deepEqual(await response.json(), { match });
  }
  for (const invalid of ["", ", ", "x".repeat(1001), 32]) assert.equal((await query(invalid)).status, 400);
  globalThis.__phrasesRouteUser.subject = "user-b";
  assert.deepEqual(await (await query("управлять")).json(), { match: "none" });
  globalThis.__phrasesRouteUser = null;
  assert.equal((await query("управлять")).status, 401);
  assert.equal(sqlite.prepare("SELECT total_changes() n").get().n, writes);
});

test("GET backfill stores a personal preset meaning and remains idempotent", async (t) => {
  const { sqlite } = createFixture(t);
  seedPhrase(sqlite, {
    id: "preset-break-even",
    text: "break even",
    context: "shared catalog context",
  });
  seedProgress(sqlite, "user-a", "preset-break-even", "to_learn");
  globalThis.__phrasesRouteTranslations = ["окупаться"];

  const firstGet = await route.GET(new Request("http://local.test/api/phrases"));
  assert.equal(firstGet.headers.get("X-Unmumble-Backfill"), "1");
  await route.backfillTranslations("user-a", new Request("http://local.test/api/phrases"));
  await route.backfillTranslations("user-a", new Request("http://local.test/api/phrases"));

  assert.deepEqual({ ...sqlite.prepare(`
    SELECT translation, context, updated_at
    FROM phrases WHERE id = 'preset-break-even'
  `).get() }, {
    translation: "",
    context: "shared catalog context",
    updated_at: "2026-08-29T10:00:00.000Z",
  });
  assert.deepEqual(sqlite.prepare(`
    SELECT user_id, translation, normalized_translation
    FROM phrase_meanings WHERE phrase_id = 'preset-break-even'
  `).all().map((row) => ({ ...row })), [{
    user_id: "user-a",
    translation: "окупаться",
    normalized_translation: "окупаться",
  }]);

  const secondGet = await route.GET(new Request("http://local.test/api/phrases"));
  const phrase = (await secondGet.json()).phrases.find((item) => item.id === "preset-break-even");
  assert.equal(secondGet.headers.get("X-Unmumble-Backfill"), null);
  assert.equal(phrase.translation, "окупаться");
});
