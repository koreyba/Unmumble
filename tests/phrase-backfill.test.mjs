import assert from "node:assert/strict";
import test from "node:test";
import { createBackfillHistory } from "../lib/vocabulary/backfill-history.ts";
import { fillMissingTranslations } from "../lib/vocabulary/backfill-translations.ts";
import { createFixture, seedPhrase, seedProgress } from "./helpers/phrase-data.mjs";

function fixture(t) {
  const { database, sqlite } = createFixture(t);
  const store = new Map();
  const cache = {
    async match(key) { return store.get(key)?.clone(); },
    async put(key, response) { store.set(key, response.clone()); },
  };
  globalThis.caches = { open: async () => cache };
  t.after(() => { delete globalThis.caches; });
  const request = new Request("https://local.test/api/phrases");
  function add(id, text, translation = "") {
    seedPhrase(sqlite, { id, text, translation, ...(translation ? { sourceType: "custom", ownerId: "user-a" } : {}) });
    seedProgress(sqlite, "user-a", id, "to_learn");
  }
  function coveredPrefix(count) {
    for (let i = 0; i < count; i++) {
      add("source-" + i, "Covered " + i);
      add("sibling-" + i, "Covered " + i, "one, two");
    }
    add("tail", "Remainder");
  }
  const visit = (translate, history = createBackfillHistory()) =>
    fillMissingTranslations(database, "user-a", translate, history("user-a", request));
  const saved = () => sqlite.prepare("SELECT phrase_id FROM phrase_meanings WHERE user_id = 'user-a' ORDER BY phrase_id")
    .all().map(row => row.phrase_id);
  return { add, coveredPrefix, visit, saved, store, sqlite };
}

test("cold visits advance past covered pages without caching learner or card content", async t => {
  const { coveredPrefix, visit, saved, store } = fixture(t);
  coveredPrefix(20);
  const calls = [];
  const translate = async texts => {
    calls.push(texts.length);
    return texts.map(() => "one");
  };
  for (let i = 0; i < 5; i++) await visit(translate);
  assert.deepEqual(saved(), ["tail"]);
  assert.deepEqual(calls, [10, 10, 1]);
  for (const [url, response] of store) {
    assert.doesNotMatch(url + await response.text(), /user-a|source-|sibling-|Covered|tail|Remainder|one/);
  }
});

test("a rejected batch is isolated across cold visits", async t => {
  const { add, visit, saved } = fixture(t);
  add("bad", "Rejected");
  add("good", "Valid");
  const translate = async texts => {
    if (texts.includes("Rejected")) throw new Error("Rejected input");
    return texts.map(() => "one");
  };
  await assert.rejects(visit(translate), /Rejected/);
  await assert.rejects(visit(translate), /Rejected/);
  await visit(translate);
  assert.deepEqual(saved(), ["good"]);
});

test("a position reused by another learner cannot move this learner's cursor", async t => {
  const { add, visit, saved, sqlite } = fixture(t);
  for (let i = 0; i < 11; i++) add("word-" + String(i).padStart(2, "0"), "Word " + i);
  const translate = async texts => texts.map(() => "one");
  await visit(translate);
  assert.equal(saved().length, 10);
  seedPhrase(sqlite, { id: "zzz", text: "Other learner" });
  sqlite.exec("UPDATE phrase_progress SET user_id='user-b', phrase_id='zzz' WHERE phrase_id='word-09'");
  await visit(translate);
  assert.equal(saved().length, 11);
});

test("a warm isolate still advances when the shared cache is offline", async t => {
  const { coveredPrefix, visit, saved } = fixture(t);
  globalThis.caches.open = async () => { throw new Error("Offline"); };
  coveredPrefix(10);
  const warm = createBackfillHistory();
  const translate = async texts => texts.map(() => "one");
  await visit(translate, warm);
  await visit(translate, warm);
  assert.deepEqual(saved(), ["tail"]);
});
