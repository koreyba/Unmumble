import assert from "node:assert/strict";
import test from "node:test";
import { createFixture, seedPhrase, seedProgress, seedMeaning } from "./helpers/phrase-data.mjs";
import { route, edit, practicePhrase } from "./helpers/phrase-route.mjs";

test("PUT corrects the displayed meaning and text without moving the phrase or rewriting other meanings", async (t) => {
  const { sqlite } = createFixture(t);
  const id = "mine";
  const previous = { text: "sleep lik a log", translation: "плохо" };
  seedPhrase(sqlite, { id, text: previous.text, ownerId: "user-a", sourceType: "custom" });
  seedProgress(sqlite, "user-a", id, "learnt");
  for (const [key, translation] of [["first", previous.translation], ["second", "крепко"]]) {
    seedMeaning(sqlite, { id: key, userId: "user-a", phraseId: id, translation, context: "last night" });
  }
  const changes = { text: "sleep like a log", translation: "Спать как сурок" };
  const response = await edit(id, previous, changes);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { id, ...changes, context: "last night" });
  const result = await practicePhrase(id);
  assert.equal(result.text, changes.text);
  assert.equal(result.translation, changes.translation);
  assert.equal(result.context, "last night");
  assert.equal(result.updated_at, "2026-08-29T10:00:00.000Z");
  assert.equal(result.status, "learnt");
  assert.deepEqual(sqlite.prepare("SELECT normalized_translation FROM phrase_meanings WHERE phrase_id = ? ORDER BY id")
    .all(id).map(row => row.normalized_translation), ["спать как сурок", "крепко"]);
  assert.equal((await edit(id, previous, changes)).status, 409);
  assert.equal((await edit(id, changes, { translation: "КРЕПКО" })).status, 409);
});

test("PUT corrects an older custom translation without masking the context or a second meaning", async (t) => {
  const { sqlite } = createFixture(t);
  const previous = { text: "sleep in", translation: "поспать" };
  seedPhrase(sqlite, { id: "old", ...previous, ownerId: "user-a", sourceType: "custom", context: "on Sundays" });
  seedProgress(sqlite, "user-a", "old", "to_learn");
  seedMeaning(sqlite, { id: "second", userId: "user-a", phraseId: "old", translation: "проспать" });
  const response = await edit("old", previous, { translation: "поспать подольше" });
  assert.equal(response.status, 200);
  const phrase = await practicePhrase("old");
  assert.equal(phrase.translation, "поспать подольше");
  assert.equal(phrase.context, "on Sundays");
  assert.equal(sqlite.prepare("SELECT translation FROM phrase_meanings WHERE id = 'second'").get().translation, "проспать");
});

test("PUT keeps a preset translation personal and moves only this learner's links on rename", async (t) => {
  const { sqlite } = createFixture(t);
  const id = "shared";
  const previous = { text: "run daily", translation: "бегать" };
  seedPhrase(sqlite, { id, ...previous, context: "each day" });
  for (const userId of ["user-a", "user-b"]) {
    seedProgress(sqlite, userId, id, "learning_now");
    sqlite.prepare(`INSERT INTO phrase_examples (id, phrase_id, user_id, provider, external_id, query, created_at)
      VALUES (?, ?, ?, 'youglish', ?, ?, '2026-08-29T10:00:00.000Z')`).run(userId, id, userId, userId, previous.text);
  }
  const personal = { ...previous, translation: "бегать каждый день" };
  const translated = await edit(id, previous, personal);
  assert.equal(translated.status, 200);
  assert.equal((await translated.json()).id, id);
  assert.equal((await practicePhrase(id)).translation, personal.translation);
  const changes = { text: "run each morning", translation: "бегать по утрам" };
  const renamed = await edit(id, personal, changes);
  assert.equal(renamed.status, 200);
  const { id: copy } = await renamed.json();
  assert.notEqual(copy, id);
  const phrase = await practicePhrase(copy);
  assert.equal(phrase.sourceType, "custom");
  assert.equal(phrase.translation, changes.translation);
  assert.equal(phrase.context, "each day");
  assert.equal(phrase.status, "learning_now");
  assert.equal(phrase.updated_at, "2026-08-29T10:00:00.000Z");
  assert.deepEqual({ ...sqlite.prepare("SELECT text, translation FROM phrases WHERE id = ?").get(id) }, previous);
  for (const table of ["phrase_progress", "phrase_examples"]) {
    assert.deepEqual(sqlite.prepare(`SELECT phrase_id FROM ${table} WHERE phrase_id IN (?, ?) ORDER BY user_id`)
      .all(id, copy).map(row => row.phrase_id), [copy, id]);
  }
  globalThis.__phrasesRouteUser.subject = "user-b";
  assert.equal((await practicePhrase(id)).translation, previous.translation);
  assert.equal(await practicePhrase(copy), undefined);
});

test("PUT rejects invalid, inaccessible, duplicate or removed phrases and rolls back a partial edit", async (t) => {
  const { sqlite, database } = createFixture(t);
  const previous = { text: "old wording", translation: "старое" };
  seedPhrase(sqlite, { id: "shared", ...previous });
  seedProgress(sqlite, "user-a", "shared", "to_learn");
  seedPhrase(sqlite, { id: "foreign", ...previous, sourceType: "custom", ownerId: "user-b" });
  seedProgress(sqlite, "user-b", "foreign", "learnt");
  seedPhrase(sqlite, { id: "other", text: "other wording", translation: previous.translation });
  seedProgress(sqlite, "user-a", "other", "learnt");
  const changes = { text: "corrected wording", translation: "новое" };
  assert.equal((await edit("foreign", previous, changes)).status, 404);
  assert.equal((await edit("shared", previous, { text: " " })).status, 400);
  assert.equal((await edit("shared", previous, { text: "x".repeat(241) })).status, 400);
  assert.equal((await edit("shared", previous, { text: "OTHER WORDING" })).status, 409);
  database.faults.failAtBatchIndex(1);
  assert.equal((await edit("shared", previous, changes)).status, 500);
  assert.equal(sqlite.prepare("SELECT id FROM phrases WHERE text = ?").get(changes.text), undefined);
  assert.equal((await practicePhrase("shared")).translation, previous.translation);
  sqlite.exec("DELETE FROM phrase_progress WHERE phrase_id = 'shared'");
  assert.equal((await edit("shared", previous, changes)).status, 404);
});

test("clearing a translation survives backfill, re-adding the same text and moving queues", async (t) => {
  const { sqlite } = createFixture(t);
  const url = "http://local.test/api/phrases";
  const previous = { text: "awe", translation: "трепет" };
  seedPhrase(sqlite, { id: "awe", text: previous.text, sourceType: "custom", ownerId: "user-a" });
  seedProgress(sqlite, "user-a", "awe", "learning_now");
  seedMeaning(sqlite, { id: "primary", userId: "user-a", phraseId: "awe", translation: previous.translation, context: "in awe" });
  const result = await edit("awe", previous, { translation: "   " });
  assert.equal(result.status, 200);
  assert.deepEqual(await result.json(), { id: "awe", text: "awe", translation: "", context: "" });
  const cleared = await route.GET(new Request(url));
  assert.equal(cleared.headers.get("X-Unmumble-Backfill"), null);
  assert.equal((await cleared.json()).phrases.find(item => item.id === "awe").translation, "");
  await route.backfillTranslations("user-a", new Request(url));
  const move = await route.PATCH(new Request(url, {
    method: "PATCH", body: JSON.stringify({ id: "awe", status: "learnt" }),
  }));
  assert.equal((await move.json()).translation, "");
  const again = await route.POST(new Request(url, { method: "POST", body: JSON.stringify({ text: "awe" }) }));
  assert.equal((await again.json()).translation, "");
  assert.equal(globalThis.__phrasesRouteTranslationCalls, 0);
  assert.equal((await practicePhrase("awe")).status, "learnt");
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM phrase_meanings WHERE phrase_id = 'awe'").get().n, 0);
  assert.equal((await edit("awe", previous, { translation: "stale" })).status, 409);
  assert.equal((await edit("awe", { text: "awe", translation: "" }, { translation: "благоговение" })).status, 200);
  assert.equal((await practicePhrase("awe")).translation, "благоговение");
});

test("clearing a shared translation is personal, and replacing it leaves other meanings intact", async (t) => {
  const { sqlite } = createFixture(t);
  const original = { text: "sense of wonder", translation: "чувство удивления" };
  seedPhrase(sqlite, { id: "wonder", ...original, context: "a shared example" });
  for (const user of ["user-a", "user-b"]) seedProgress(sqlite, user, "wonder", "to_learn");
  const blank = { ...original, translation: "" };
  const cleared = await edit("wonder", original, blank);
  assert.equal(cleared.status, 200);
  assert.equal((await cleared.json()).context, "a shared example");
  assert.equal((await practicePhrase("wonder")).translation, "");
  globalThis.__phrasesRouteUser.subject = "user-b";
  assert.equal((await practicePhrase("wonder")).translation, original.translation);
  globalThis.__phrasesRouteUser.subject = "user-a";
  seedMeaning(sqlite, { id: "extra", userId: "user-a", phraseId: "wonder", translation: "другой смысл" });
  assert.equal((await edit("wonder", blank, { translation: "восхищение" })).status, 200);
  assert.equal((await practicePhrase("wonder")).translation, "восхищение");
  const updated = await edit("wonder", { ...original, translation: "восхищение" }, { text: "full of wonder", translation: "" });
  assert.equal(updated.status, 200);
  const { id, context } = await updated.json();
  assert.equal(context, "");
  assert.equal((await practicePhrase(id)).translation, "");
  assert.deepEqual(sqlite.prepare("SELECT translation FROM phrase_meanings WHERE phrase_id = ?").all(id)
    .map(row => row.translation), ["другой смысл"]);
  assert.equal(sqlite.prepare("SELECT translation FROM phrases WHERE id = 'wonder'").get().translation, original.translation);
});
