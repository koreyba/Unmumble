import assert from "node:assert/strict";
import test from "node:test";
import {
  GUEST_LIBRARY_STORAGE_KEY, LEGACY_GUEST_LIBRARY_STORAGE_KEYS,
  addGuestPhrase, guestSavedExamplesForPhrase, normalizeGuestLibrary, removeGuestPhrase,
  saveGuestVideo, toggleGuestSavedExample, writeMigratedStorage,
} from "../lib/guest-library.ts";
import { createTrainer } from "./helpers/trainer-harness.mjs";

const createdAt = "2026-03-24T11:00:00.000Z";
const updatedAt = "2026-03-25T10:00:00.000Z";
const phrase = { id: "guest-a", text: "speak up", status: "pick", createdAt, updatedAt: createdAt };
const example = { phraseId: phrase.id, provider: "youglish", externalId: "example0001", query: phrase.text };
const video = {
  videoId: example.externalId, originPhraseId: phrase.id, originQuery: phrase.text, restoreQuery: "please speak up",
  restoreAnchorTime: "0", originCaption: "Please speak up.", accent: "UK",
};

test("a legacy card survives promotion, serialization and consumption by the bundled Trainer", async t => {
  const prior = normalizeGuestLibrary({ version: 1, customPhrases: [phrase] });
  const input = { text: "SPEAK UP", translation: "говори громче" };
  assert.equal(addGuestPhrase(prior, input, updatedAt).created, true, "a blank pick is not an active blank card");
  const active = addGuestPhrase(prior, { text: input.text }, updatedAt);
  assert.equal(active.created, false);
  const saved = addGuestPhrase(active.state, input, updatedAt);
  assert.equal(saved.created, false);
  assert.equal(saved.phrase.id, phrase.id);
  assert.equal(saved.phrase.status, "to_learn");
  assert.equal(saved.phrase.updatedAt, updatedAt);
  assert.equal(prior.customPhrases[0].status, "pick");
  assert.equal(prior.customPhrases[0].translation, "");

  const withExample = toggleGuestSavedExample(saved.state, {
    ...example, metadata: { valid: "   spaced    words ", invalid: 0 },
  }, updatedAt);
  const withVideo = saveGuestVideo(withExample.state, video, updatedAt);
  const raw = JSON.stringify(withVideo.state);
  const trainer = await createTrainer({
    url: "https://listen-to-learn.test/trainer?phrase=speak+up",
    beforeStart(window) { window.localStorage.setItem(LEGACY_GUEST_LIBRARY_STORAGE_KEYS[0], raw); },
  });
  t.after(trainer.close);
  const win = trainer.document.defaultView;
  const read = () => win.UnmumbleTrainer.loadGuestLibrary();
  assert.equal(win.localStorage.getItem(GUEST_LIBRARY_STORAGE_KEY), raw);
  assert.equal(new URL(trainer.location()).searchParams.get("phraseId"), phrase.id);
  assert.equal(JSON.stringify(read()), raw);
  assert.equal(read().savedVideos[0].restoreAnchorTime, 0);
  assert.deepEqual(guestSavedExamplesForPhrase(read(), phrase.id)[0].metadata, { valid: "spaced words" });

  const removed = removeGuestPhrase(read(), phrase.id);
  assert.deepEqual(removed.customPhrases, []);
  assert.deepEqual(removed.savedExamples, []);
  assert.deepEqual(removed.savedVideos, withVideo.state.savedVideos);
  writeMigratedStorage(win.localStorage, GUEST_LIBRARY_STORAGE_KEY, LEGACY_GUEST_LIBRARY_STORAGE_KEYS, JSON.stringify(removed));
  assert.equal(JSON.stringify(read()), JSON.stringify(removed));
  assert.equal(win.localStorage.getItem(LEGACY_GUEST_LIBRARY_STORAGE_KEYS[0]), JSON.stringify(removed));
  assert.deepEqual(trainer.scriptErrors, []);
});

test("video updates preserve implicit fields, distinguish explicit blank accents and keep the original snapshot", () => {
  const old = saveGuestVideo(normalizeGuestLibrary(null), video, createdAt);
  const update = { videoId: video.videoId, originQuery: "new", restoreQuery: "new", restoreAnchorTime: 3.75 };
  const saved = saveGuestVideo(old.state, update, updatedAt);
  assert.deepEqual(saved.video, {
    ...old.video, ...update, originPhraseId: phrase.id, originCaption: video.originCaption, accent: "uk", updatedAt,
  });
  assert.equal(old.video.updatedAt, createdAt);
  assert.equal(old.video.restoreAnchorTime, 0);
  assert.equal(saveGuestVideo(saved.state, { ...update, accent: "" }, updatedAt).video.accent, "");
});

test("bounded decoding applies the storage limits before dropping malformed entries", () => {
  const records = (size, item) => [null, ...Array.from({ length: size }, (_, i) =>
    ({ ...item, id: "record-" + i, createdAt, updatedAt }))];
  const statuses = Array.from({ length: 500 }, (_, i) => ["card-" + i, "learnt"]);
  const state = normalizeGuestLibrary({
    statuses: Object.fromEntries([["invalid", "unknown"], ...statuses]),
    customPhrases: records(200, phrase),
    savedExamples: records(500, example),
    savedVideos: records(200, video),
  });
  assert.equal(Object.keys(state.statuses).length, 499);
  assert.equal(state.statuses["card-499"], undefined);
  for (const [items, limit] of [[state.customPhrases, 200], [state.savedExamples, 500], [state.savedVideos, 200]]) {
    assert.equal(items.length, limit - 1);
    assert.equal(items.at(-1).id, "record-" + (limit - 2));
  }
  assert.deepEqual(normalizeGuestLibrary(state), state);
});
