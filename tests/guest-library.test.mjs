import assert from "node:assert/strict";
import test from "node:test";
import {
  addGuestPhrase,
  createGuestLibrary,
  editGuestPhrase,
  normalizeGuestLibrary,
  removeGuestPhrase,
  removeGuestSavedExample,
  removeGuestSavedVideo,
  saveGuestVideo,
  setGuestPhraseStatus,
  toggleGuestSavedExample,
} from "../lib/guest-library.ts";

test("malformed guest storage normalizes to an empty safe library", () => {
  const state = normalizeGuestLibrary({
    version: 99,
    statuses: { "preset-0": "not-a-status", "preset-1": "to_learn" },
    customPhrases: [{ text: "  hello  " }, null],
    savedExamples: [{ secret: "must disappear" }],
  });

  assert.deepEqual(state, {
    version: 2,
    statuses: { "preset-1": "to_learn" },
    statusUpdatedAt: {},
    catalogTranslations: {},
    customPhrases: [],
    savedExamples: [],
    savedVideos: [],
  });
});

test("version-one guest storage gains an empty saved-video library without losing data", () => {
  const state = normalizeGuestLibrary({
    version: 1,
    statuses: { "preset-0": "learning_now" },
    customPhrases: [],
    savedExamples: [],
  });

  assert.equal(state.version, 2);
  assert.equal(state.statuses["preset-0"], "learning_now");
  assert.deepEqual(state.savedVideos, []);
});

test("guest saved-video normalization keeps only bounded valid YouTube records", () => {
  const state = normalizeGuestLibrary({
    savedVideos: [
      {
        id: "guest-video-1",
        videoId: "M7lc1UVf-VE",
        originPhraseId: " preset-0 ",
        originQuery: "  courage  ",
        restoreQuery: "  have courage  ",
        restoreAnchorTime: 96.5,
        originCaption: "  have courage  ",
        language: " English ",
        accent: " us ",
        createdAt: "2026-08-25T09:00:00.000Z",
        updatedAt: "2026-08-25T10:00:00.000Z",
      },
      { id: "bad", videoId: "not a video id" },
    ],
  });

  assert.deepEqual(state.savedVideos, [{
    id: "guest-video-1",
    videoId: "M7lc1UVf-VE",
    originPhraseId: "preset-0",
    originQuery: "courage",
    restoreQuery: "have courage",
    restoreAnchorTime: 96.5,
    originCaption: "have courage",
    language: "english",
    accent: "us",
    createdAt: "2026-08-25T09:00:00.000Z",
    updatedAt: "2026-08-25T10:00:00.000Z",
  }]);
});

test("guest video save deduplicates by video id and refreshes origin context", () => {
  const first = saveGuestVideo(createGuestLibrary(), {
    videoId: "M7lc1UVf-VE",
    originPhraseId: "preset-0",
    originQuery: "courage",
    restoreQuery: "courage",
    restoreAnchorTime: 90,
    originCaption: "have courage",
    language: "english",
    accent: "us",
  }, "2026-08-25T09:00:00.000Z");
  const second = saveGuestVideo(first.state, {
    videoId: "M7lc1UVf-VE",
    originPhraseId: "preset-1",
    originQuery: "real courage",
    restoreQuery: "real courage",
    restoreAnchorTime: 180,
    originCaption: "that takes real courage",
    language: "english",
    accent: "uk",
  }, "2026-08-25T10:00:00.000Z");

  assert.equal(first.created, true);
  assert.equal(second.created, false);
  assert.equal(second.state.savedVideos.length, 1);
  assert.equal(second.video.id, first.video.id);
  assert.equal(second.video.createdAt, "2026-08-25T09:00:00.000Z");
  assert.equal(second.video.updatedAt, "2026-08-25T10:00:00.000Z");
  assert.equal(second.video.originPhraseId, "preset-1");
  assert.equal(second.video.restoreQuery, "real courage");
  assert.equal(second.video.restoreAnchorTime, 180);
  assert.equal(second.video.originCaption, "that takes real courage");
  assert.equal(second.video.language, "english");
  assert.equal(second.video.accent, "uk");
});

test("new guest video saves require display query, restore query and measured anchor", () => {
  const missingRestoreQuery = saveGuestVideo(createGuestLibrary(), {
    videoId: "M7lc1UVf-VE",
    originQuery: "courage",
    language: "english",
  });
  const saved = saveGuestVideo(createGuestLibrary(), {
    videoId: "M7lc1UVf-VE",
    originQuery: "courage",
    restoreQuery: "have courage",
    restoreAnchorTime: 90,
    language: "ENGLISH",
    accent: "invalid",
  }, "2026-08-25T09:00:00.000Z");

  assert.equal(missingRestoreQuery.created, false);
  assert.equal(missingRestoreQuery.video, null);
  const missingAnchor = saveGuestVideo(createGuestLibrary(), {
    videoId: "M7lc1UVf-VE",
    originQuery: "courage",
    restoreQuery: "have courage",
  });
  assert.equal(missingAnchor.video, null);
  const blankAnchor = saveGuestVideo(createGuestLibrary(), {
    videoId: "M7lc1UVf-VE",
    originQuery: "courage",
    restoreQuery: "have courage",
    restoreAnchorTime: "   ",
  });
  assert.equal(blankAnchor.video, null);
  assert.equal(saved.video.language, "english");
  assert.equal(saved.video.accent, "");
});

test("legacy guest videos without a restore query are intentionally dropped", () => {
  const state = normalizeGuestLibrary({
    savedVideos: [{
      id: "legacy-video",
      videoId: "M7lc1UVf-VE",
      originQuery: "courage",
      createdAt: "2026-08-25T09:00:00.000Z",
      updatedAt: "2026-08-25T09:00:00.000Z",
    }],
  });

  assert.deepEqual(state.savedVideos, []);
});

test("guest video removal does not affect phrase examples", () => {
  const example = toggleGuestSavedExample(createGuestLibrary(), {
    phraseId: "preset-0",
    provider: "youglish",
    externalId: "M7lc1UVf-VE",
    query: "courage",
  }, "2026-08-25T09:00:00.000Z");
  const saved = saveGuestVideo(example.state, {
    videoId: "M7lc1UVf-VE",
    originPhraseId: "preset-0",
    originQuery: "courage",
    restoreQuery: "courage",
    restoreAnchorTime: 90,
  }, "2026-08-25T09:00:00.000Z");
  const removed = removeGuestSavedVideo(saved.state, saved.video.id);

  assert.equal(removed.savedVideos.length, 0);
  assert.equal(removed.savedExamples.length, 1);
});

test("guest video saves keep only the 200 newest records", () => {
  let state = createGuestLibrary();
  for (let index = 0; index < 201; index += 1) {
    state = saveGuestVideo(state, {
      videoId: `v${String(index).padStart(10, "0")}`,
      originQuery: `query ${index}`,
      restoreQuery: `restore ${index}`,
      restoreAnchorTime: index,
    }, new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString()).state;
  }

  assert.equal(state.savedVideos.length, 200);
  assert.equal(state.savedVideos[0].videoId, "v0000000200");
  assert.equal(state.savedVideos.some((video) => video.videoId === "v0000000000"), false);
});

test("guest phrase status changes stay in the local state", () => {
  const initial = createGuestLibrary();
  const next = setGuestPhraseStatus(initial, "preset-0", "to_learn", "2026-08-23T20:00:00.000Z");

  assert.equal(initial.statuses["preset-0"], undefined);
  assert.equal(next.statuses["preset-0"], "to_learn");
  assert.equal(normalizeGuestLibrary(next).statusUpdatedAt["preset-0"], "2026-08-23T20:00:00.000Z");
  assert.deepEqual(removeGuestPhrase(next, "preset-0").statusUpdatedAt, {});
});

test("custom guest phrase creation is normalized and idempotent by text", () => {
  const first = addGuestPhrase(createGuestLibrary(), {
    text: "  I am gonna  ",
    context: "  example  ",
    translation: "  я собираюсь  ",
  }, "2026-08-23T20:00:00.000Z");
  const second = addGuestPhrase(first.state, { text: "i am gonna" }, "2026-08-23T20:01:00.000Z");

  assert.equal(first.created, true);
  assert.equal(second.created, false);
  assert.equal(second.state.customPhrases.length, 1);
  assert.equal(second.state.customPhrases[0].status, "to_learn");
  assert.equal(second.state.customPhrases[0].context, "example");
  assert.equal(second.state.customPhrases[0].translation, "я собираюсь");
});

test("guest saved examples toggle by phrase, provider and external id", () => {
  const input = {
    phraseId: "preset-0",
    provider: "tatoeba",
    externalId: "123",
    query: "I don't know if it's",
    caption: "I don't know if it's working",
    accent: "",
    metadata: { sentenceId: "123" },
  };
  const saved = toggleGuestSavedExample(createGuestLibrary(), input, "2026-08-23T20:00:00.000Z");
  const removed = toggleGuestSavedExample(saved.state, input, "2026-08-23T20:01:00.000Z");

  assert.equal(saved.saved, true);
  assert.equal(saved.state.savedExamples.length, 1);
  assert.equal(removed.saved, false);
  assert.equal(removed.state.savedExamples.length, 0);
});

test("guest saved examples can be removed without affecting other examples", () => {
  const first = toggleGuestSavedExample(createGuestLibrary(), {
    phraseId: "preset-0",
    provider: "youglish",
    externalId: "video-1",
    query: "hello",
  }, "2026-08-23T20:00:00.000Z");
  const second = toggleGuestSavedExample(first.state, {
    phraseId: "preset-0",
    provider: "youglish",
    externalId: "video-2",
    query: "hello",
  }, "2026-08-23T20:01:00.000Z");
  const removed = removeGuestSavedExample(second.state, second.state.savedExamples[1].id);

  assert.equal(removed.savedExamples.length, 1);
  assert.equal(removed.savedExamples[0].externalId, "video-2");
});

test("removing a guest phrase resets a preset and deletes a custom phrase", () => {
  const added = addGuestPhrase(createGuestLibrary(), { text: "custom phrase" }, "2026-08-23T20:00:00.000Z");
  const withStatus = setGuestPhraseStatus(added.state, "preset-0", "learning_now");
  const afterPreset = removeGuestPhrase(withStatus, "preset-0");
  const afterCustom = removeGuestPhrase(afterPreset, added.phrase.id);

  assert.equal(afterPreset.statuses["preset-0"], undefined);
  assert.equal(afterCustom.customPhrases.length, 0);
});

test("guest edits preserve the queue timestamp, saved clips and videos through a catalog rename", () => {
  const phrase = { id: "preset-0", text: "courage", sourceType: "catalog", status: "learnt", updated_at: "2026-08-25T09:00:00.000Z" };
  let state = setGuestPhraseStatus(createGuestLibrary(), phrase.id, phrase.status, phrase.updated_at);
  state = toggleGuestSavedExample(state, {
    phraseId: phrase.id, provider: "youglish", externalId: "M7lc1UVf-VE", query: phrase.text,
  }).state;
  state = saveGuestVideo(state, {
    originPhraseId: phrase.id, videoId: "M7lc1UVf-VE", originQuery: phrase.text,
    restoreQuery: "have courage", restoreAnchorTime: 90, language: "english",
  }).state;
  const translated = editGuestPhrase(state, phrase, { text: phrase.text, translation: "смелость" });
  assert.equal(normalizeGuestLibrary(translated).catalogTranslations[phrase.id], "смелость");
  const saved = normalizeGuestLibrary(editGuestPhrase(translated, phrase, { text: "have courage", translation: "мужайся" }));
  const [copy] = saved.customPhrases;
  assert.equal(copy.text, "have courage");
  assert.equal(copy.updatedAt, phrase.updated_at);
  assert.equal(copy.status, phrase.status);
  assert.equal(saved.savedExamples[0].phraseId, copy.id);
  assert.equal(saved.savedVideos[0].originPhraseId, copy.id);
  assert.deepEqual(saved.catalogTranslations, {});
  assert.deepEqual(saved.statuses, {});
});

test("guest cards keep one queue and example per translation and match comma-separated variants", () => {
  const first = addGuestPhrase(createGuestLibrary(), {
    text: "run", translation: "управлять, руководить", context: "They run a café.",
  });
  const learned = setGuestPhraseStatus(first.state, first.phrase.id, "learnt", "2026-01-01T10:00:00Z");
  const second = addGuestPhrase(learned, { text: "Run", translation: "бегать", context: "I run." });
  assert.equal(second.created, true);
  assert.notEqual(second.phrase.id, first.phrase.id);
  assert.equal(second.phrase.status, "to_learn");
  for (const translation of ["руководить", "РУКОВОДИТЬ, управлять"]) {
    const existing = addGuestPhrase(second.state, { text: "RUN", translation, context: "Other." });
    assert.equal(existing.created, false);
    assert.equal(existing.phrase.id, first.phrase.id);
    assert.equal(existing.phrase.context, "They run a café.");
    assert.equal(existing.phrase.status, "learnt");
    assert.equal(existing.phrase.updatedAt, "2026-01-01T10:00:00Z");
  }
  const partial = addGuestPhrase(second.state, { text: "run", translation: "управлять, заведовать" });
  assert.equal(partial.created, true);
  assert.equal(partial.state.customPhrases.length, 3);
  assert.throws(() => editGuestPhrase(second.state, {
    ...second.phrase, sourceType: "custom", updated_at: second.phrase.updatedAt,
  }, { text: "run", translation: "руководить, управлять" }), /practice.duplicate/);
});

test("adding a translation to a single blank guest card keeps its ID, timestamp and example", () => {
  const first = addGuestPhrase(createGuestLibrary(), { text: "run", context: "I run." });
  const result = addGuestPhrase(first.state, { text: "RUN", translation: "бегать", context: "I run daily." });
  assert.equal(result.created, false);
  assert.equal(result.phrase.id, first.phrase.id);
  assert.equal(result.phrase.updatedAt, first.phrase.updatedAt);
  assert.equal(result.phrase.translation, "бегать");
  assert.equal(result.phrase.context, "I run.");
  assert.equal(result.state.customPhrases.length, 1);
});
