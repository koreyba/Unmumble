import assert from "node:assert/strict";
import test from "node:test";
import { createGuestLibrary, normalizeGuestLibrary, saveGuestVideo } from "../lib/guest-library.ts";
import { parseVideoTime } from "../lib/video-time.ts";
import { buildFullVideoTrainerUrl } from "../lib/youglish-full-video.ts";
import { createTrainer, nextTurn } from "./helpers/trainer-harness.mjs";
import { videoTimeCases } from "./helpers/video-time-cases.ts";

const origin = { videoId: "abc123abc45", originQuery: "word", restoreQuery: "the word" };

test("restore anchors distinguish missing values from zero and keep legacy numeric coercion", () => {
  for (const [input, expected] of videoTimeCases) {
    assert.equal(parseVideoTime(input), expected, JSON.stringify(input));
  }
  for (const input of [NaN, Infinity, -Infinity]) assert.equal(parseVideoTime(input), null);
});

test("guest saves, stored videos and full-video URLs accept the same measured anchors", () => {
  for (const [restoreAnchorTime, expected] of videoTimeCases) {
    const input = { ...origin, restoreAnchorTime };
    const label = JSON.stringify(input);
    const { video } = saveGuestVideo(createGuestLibrary(), input);
    assert.equal(video?.restoreAnchorTime ?? null, expected, label);
    const { savedVideos } = normalizeGuestLibrary({ savedVideos: [{ ...input, id: "anchor" }] });
    assert.equal(savedVideos[0]?.restoreAnchorTime ?? null, expected, label);
    const url = buildFullVideoTrainerUrl(input);
    if (expected === null) assert.equal(url, "", label);
    else assert.equal(new URL(url, "https://unmumble.test").searchParams.get("restoreAnchorTime"), String(expected), label);
  }
});

test("Trainer passes the parsed URL anchor to progress sync, including zero and missing values", async () => {
  for (const [input, expected] of videoTimeCases) {
    // The URL supplies strings or an absent parameter. JSON booleans are not URL inputs.
    if (typeof input === "boolean" || input === undefined) continue;
    const url = new URL("https://unmumble.test/trainer?fullVideo=1&video=abc123abc45&query=word&restoreQuery=the+word");
    if (input !== null) url.searchParams.set("restoreAnchorTime", String(input));
    const anchors = [];
    const trainer = await createTrainer({
      url: url.href,
      fetchImpl: async (path, options) => {
        if (path === "/api/videos" && options?.method === "POST") {
          anchors.push(JSON.parse(options.body).restoreAnchorTime);
        }
        return { ok: true, json: async () => ({ user: { id: "listener" }, phrases: [], videos: [] }) };
      },
    });
    try {
      trainer.events.onVideoChange({ video: origin.videoId, trackNumber: 0 });
      trainer.events.onPlayerStateChange({ state: 2 });
      await nextTurn();
      assert.deepEqual(anchors, [expected], url.href);
    } finally {
      trainer.close();
    }
  }
});
