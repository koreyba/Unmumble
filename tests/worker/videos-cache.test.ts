import { expect, it } from "vitest";
import { db, get, list, other, owner, remove, save, setupVideoFixtures } from "./videos-fixture";

setupVideoFixtures();

async function unchanged(etag: string) {
  const response = await get(owner, etag);
  expect(response.status).toBe(304);
  expect(response.headers.get("etag")).toBe(etag);
  expect(response.headers.get("cache-control")).toBe("private, no-cache");
  expect(await response.text()).toBe("");
}

it("revalidates identical content only for the same account", async () => {
  const empty = await list();
  await unchanged(empty.etag);
  const second = await list(other, empty.etag);
  expect(second.videos).toEqual(empty.videos);
  expect(second.etag).not.toBe(empty.etag);
  await save({ progress: { seconds: 5 } }, other);
  await unchanged(empty.etag);
});

it("changes the tag when deleting an origin clears its link without touching updated_at", async () => {
  const video = await save({ originPhraseId: "video-origin" });
  const before = await list();
  expect(before.videos).toEqual([video]);
  await db.prepare("DELETE FROM phrases WHERE id = 'video-origin'").run();
  const after = await list(owner, before.etag);
  expect(after.videos).toEqual([{ ...video, originPhraseId: "" }]);
  expect(after.etag).not.toBe(before.etag);
  await unchanged(after.etag);
});

it("revalidates all 200 visible rows when deleting a non-leading entry reveals the next row", async () => {
  await db.prepare(`
    WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 200)
    INSERT INTO saved_videos (id, user_id, youtube_video_id, restore_query, restore_anchor_seconds, created_at, updated_at)
    SELECT printf('row-%03d', i), ?, printf('clip%07d', i), 'query', i, '2026-01-01', '2026-01-01' FROM n
  `).bind(owner).run();
  const before = await list();
  expect(before.videos).toHaveLength(200);
  expect(before.videos[199].id).toBe("row-199");
  expect((await remove("row-100")).status).toBe(200);
  const after = await list(owner, before.etag);
  expect(after.videos).toHaveLength(200);
  expect(after.videos[0]).toEqual(before.videos[0]);
  expect(after.videos.slice(0, -1)).toEqual(before.videos.filter(video => video.id !== "row-100"));
  expect(after.videos[199].id).toBe("row-200");
  expect(after.etag).not.toBe(before.etag);
  await unchanged(after.etag);
});

it("depends on the serialized response even when the timestamps stay the same", async () => {
  const video = await save();
  const before = await list();
  await db.prepare("UPDATE saved_videos SET first_played_at = 'now' WHERE id = ?").bind(video.id).run();
  await unchanged(before.etag);
  await db.prepare("UPDATE saved_videos SET origin_caption = 'Зміна 🎧' WHERE id = ?").bind(video.id).run();
  const after = await list(owner, before.etag);
  expect(after.videos).toEqual([{ ...video, originCaption: "Зміна 🎧" }]);
  expect(after.etag).not.toBe(before.etag);
});
