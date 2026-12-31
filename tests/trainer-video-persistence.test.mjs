import assert from "node:assert/strict";
import test from "node:test";
import { readVideosSource } from "./helpers/sources.mjs";

test("Videos uses D1 progress for accounts and anonymous local progress for guests", async () => {
  const page = await readVideosSource();

  assert.match(page, /youtubeProgressStorageKey\(sessionUser\.id\)/);
  assert.match(page, /video\.progress/);
  assert.match(page, /mergeYouTubeProgress/);
  assert.match(page, /youtubeProgressStorageKey\(null\)/);
});
