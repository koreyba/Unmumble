import { expect, it } from "vitest";
import { withLearningLanguage } from "@/lib/learning-context";
import { db, get, list, owner, post, remove, save, setupVideoFixtures } from "./videos-fixture";

setupVideoFixtures();

it("isolates origins, resume positions and removal for the same video in two courses", async () => {
  const en = await save({ originPhraseId: "video-origin", progress: { seconds: 17 } });
  await db.prepare(`
    INSERT INTO phrases (id, text, pattern, source_type, owner_id, created_at, updated_at, learning_language)
    VALUES ('de-origin', 'Guten Tag', '', 'custom', ?, 'now', 'now', 'de')
  `).bind(owner).run();
  const de = await withLearningLanguage("de", async () => {
    expect((await list()).videos).toEqual([]);
    expect(await (await get(owner, "", "?fields=id")).json()).toEqual({ videos: [] });
    expect((await post({ language: "english" })).status).toBe(400);
    expect((await post({ accent: "us" })).status).toBe(400);
    expect((await post({ originPhraseId: "video-origin" })).status).toBe(404);
    expect((await post({ originPhraseId: "a01" })).status).toBe(404);
    const video = await save({ language: "german", originPhraseId: "de-origin" });
    expect(video).toMatchObject({ language: "german", originPhraseId: "de-origin", videoId: en.videoId });
    expect(video.id).not.toBe(en.id);
    expect(await (await get(owner, "", "?fields=id")).json()).toEqual({ videos: [{ videoId: en.videoId }] });
    const changed = await save({ progress: { seconds: 42 } }, owner, 200);
    expect(changed).toMatchObject({ id: video.id, language: "german", progress: { seconds: 42 } });
    expect((await post({ originPhraseId: "video-origin" })).status).toBe(404);
    expect((await remove(en.id)).status).toBe(404);
    expect((await list()).videos).toEqual([changed]);
    return video;
  });
  expect((await post({ originPhraseId: "de-origin" })).status).toBe(404);
  expect((await remove(de.id)).status).toBe(404);
  expect((await list()).videos).toEqual([en]);
  await withLearningLanguage("de", async () => {
    expect((await remove(de.id)).status).toBe(200);
    expect((await list()).videos).toEqual([]);
  });
  expect((await list()).videos).toEqual([en]);
});

it("returns one creation and a stable row id when the same video is saved concurrently", async () => {
  const responses = await Promise.all([post(), post()]);
  expect(responses.map(r => r.status).sort()).toEqual([200, 201]);
  const { videos } = await list();
  expect(videos).toHaveLength(1);
  for (const response of responses) {
    expect(await response.json()).toMatchObject({ created: response.status === 201, video: { id: videos[0].id } });
  }
});
