import assert from "node:assert/strict";
import test from "node:test";
import { createFixture, seedPhrase, seedProgress } from "./helpers/phrase-data.mjs";
import { route, practicePhrase } from "./helpers/phrase-route.mjs";

test("PATCH accepts a valid past updated_at when reordering across time buckets without translating", async (t) => {
  const { sqlite } = createFixture(t);
  seedPhrase(sqlite, { id: "preset-run", text: "run" });
  seedProgress(sqlite, "user-a", "preset-run", "learning_now");
  const url = "http://local.test/api/phrases";
  const movedAt = "2026-08-01T12:00:00.000Z";

  const ok = await route.PATCH(new Request(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: "preset-run", status: "learning_now", updated_at: movedAt }),
  }));
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).updated_at, movedAt);
  assert.equal(globalThis.__phrasesRouteTranslationCalls, 0);
  assert.equal((await practicePhrase("preset-run")).updated_at, movedAt);

  for (const invalid of ["not-a-date", "2099-01-01T00:00:00.000Z", 12345]) {
    const bad = await route.PATCH(new Request(url, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "preset-run", status: "learning_now", updated_at: invalid }),
    }));
    assert.equal(bad.status, 400);
  }
});

test("PATCH supports atomic batch reorders within the same queue without translating", async (t) => {
  const { sqlite } = createFixture(t);
  seedPhrase(sqlite, { id: "p1", text: "first phrase", sourceType: "custom", ownerId: "user-a" });
  seedPhrase(sqlite, { id: "p2", text: "second phrase", sourceType: "custom", ownerId: "user-a" });
  seedProgress(sqlite, "user-a", "p1", "to_learn");
  seedProgress(sqlite, "user-a", "p2", "to_learn");
  const url = "http://local.test/api/phrases";

  const ok = await route.PATCH(new Request(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      reorders: [
        { id: "p2", status: "to_learn", updated_at: "2026-08-05T12:00:00.000Z" },
        { id: "p1", status: "to_learn", updated_at: "2026-08-04T12:00:00.000Z" },
      ],
    }),
  }));
  assert.equal(ok.status, 200);
  assert.equal(globalThis.__phrasesRouteTranslationCalls, 0);
  assert.equal((await practicePhrase("p2")).updated_at, "2026-08-05T12:00:00.000Z");
  assert.equal((await practicePhrase("p1")).updated_at, "2026-08-04T12:00:00.000Z");

  // Rejects mismatched status or empty batch.
  assert.equal((await route.PATCH(new Request(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reorders: [] }),
  }))).status, 400);
  assert.equal((await route.PATCH(new Request(url, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ reorders: [{ id: "p1", status: "learnt", updated_at: "2026-08-05T12:00:00.000Z" }] }),
  }))).status, 404);
});

test("reactivating a preset cannot silently duplicate a personal card", async (t) => {
  const { sqlite } = createFixture(t);
  seedPhrase(sqlite, { id: "inactive", text: "same word", translation: "A, B" });
  seedPhrase(sqlite, { id: "own", text: "Same Word", translation: "b,a", sourceType: "custom", ownerId: "user-a" });
  seedProgress(sqlite, "user-a", "own", "learnt");
  const response = await route.PATCH(new Request("http://local.test/api/phrases", {
    method: "PATCH", body: JSON.stringify({ id: "inactive", status: "to_learn" }),
  }));
  assert.equal(response.status, 409);
  assert.equal((await practicePhrase("inactive")).status, "pick");
  assert.equal((await practicePhrase("own")).status, "learnt");
});
