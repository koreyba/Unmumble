import { expect, it } from "vitest";
import { DELETE, GET, POST } from "@/app/api/videos/route";
import { videoTimeCases } from "../helpers/video-time-cases";
import { db, endpoint, list, other, owner, post, postBody, remove, save, setupVideoFixtures } from "./videos-fixture";

setupVideoFixtures();
const progress = { seconds: 123.75, captionId: "42", captionText: "A new line." };

it("keeps the saved position and caption when a duplicate POST omits progress", async () => {
  const first = await save({ progress, originPhraseId: "video-origin", originCaption: "First", accent: "us" });
  expect(first.progress).toEqual({ ...progress, updatedAt: first.updatedAt });
  const next = await save({
    originQuery: "next word", restoreQuery: "  another  query  ", restoreAnchorTime: 3.75, accent: "UK",
  }, owner, 200);
  const { videos } = await list();
  expect(videos).toEqual([next]);
  expect(next).toMatchObject({
    id: first.id, videoId: "abc123abc45", createdAt: first.createdAt, originPhraseId: "video-origin",
    originCaption: "First", originQuery: "next word", restoreQuery: "another query", restoreAnchorTime: 3.75,
    language: "english", accent: "uk", progress: first.progress,
  });
});

it("resets progress and caption on an explicit zero", async () => {
  const first = await save({ progress });
  const next = await save({ progress: { seconds: 0 } }, owner, 200);
  expect(next.id).toBe(first.id);
  expect(next.progress).toEqual({ seconds: 0, captionId: "", captionText: "", updatedAt: next.updatedAt });
  expect((await list()).videos).toEqual([next]);
});

it("isolates the same YouTube ID, private origin, updates and deletions by account", async () => {
  const mine = await save({ progress, originPhraseId: "video-origin" });
  expect((await post({ originPhraseId: "video-origin" }, other)).status).toBe(404);
  const theirs = await save({ originPhraseId: "a01", progress: { seconds: 91 } }, other);
  expect(theirs.id).not.toBe(mine.id);
  expect(theirs.originPhraseId).toBe("a01");
  expect((await remove(mine.id, other)).status).toBe(404);
  const changed = await save({ progress: { seconds: 300 } }, owner, 200);
  expect((await list()).videos).toEqual([changed]);
  expect((await list(other)).videos).toEqual([theirs]);
  const deleted = await remove(mine.id);
  expect(deleted.status).toBe(200);
  expect(deleted.headers.get("cache-control")).toBe("no-store");
  expect(await deleted.json()).toEqual({ deleted: true });
  expect((await remove(mine.id)).status).toBe(404);
  expect((await list()).videos).toEqual([]);
  expect((await list(other)).videos).toEqual([theirs]);
});

it("requires a signed-in account on all three endpoints", async () => {
  for (const [method, handle] of Object.entries({ GET, POST, DELETE })) {
    const response = await handle(new Request(endpoint, { method }));
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
  }
});

it("rejects malformed or oversized bodies without writing", async () => {
  for (const [body, status] of [["{", 400], ["[]", 400], ["x".repeat(16_385), 413]] as const) {
    const response = await postBody(body);
    expect(response.status).toBe(status);
    expect(response.headers.get("cache-control")).toBe("no-store");
  }
  expect((await list()).videos).toEqual([]);
});

it.each([
  { videoId: "bad" }, { originQuery: " " }, { restoreQuery: "" }, { accent: "de" }, { language: "french" },
  { progress: null }, { progress: { seconds: -1 } }, { progress: { seconds: 604_801 } },
])("rejects invalid metadata %j without replacing a saved video", async invalid => {
  const first = await save({ progress });
  expect((await post(invalid)).status).toBe(400);
  expect((await list()).videos).toEqual([first]);
});

it.each(videoTimeCases)("validates the restore anchor %j", async (restoreAnchorTime, expected) => {
  if (expected === null) {
    expect((await post({ restoreAnchorTime })).status).toBe(400);
    expect((await list()).videos).toEqual([]);
  } else {
    expect((await save({ restoreAnchorTime })).restoreAnchorTime).toBe(expected);
    expect((await list()).videos[0].restoreAnchorTime).toBe(expected);
  }
});

it("hides legacy rows missing either a query or a measured anchor", async () => {
  await db.prepare(`
    INSERT INTO saved_videos (id, user_id, youtube_video_id, restore_query, restore_anchor_seconds, created_at, updated_at)
    VALUES ('legacy-query', ?, 'abc123abc46', '', 20, 'now', 'now'),
           ('legacy-anchor', ?, 'abc123abc47', 'has query', -1, 'now', 'now')
  `).bind(owner, owner).run();
  const valid = await save({ restoreQuery: "x".repeat(250) });
  expect(valid.restoreQuery).toBe("x".repeat(240));
  expect((await list()).videos).toEqual([valid]);
});
