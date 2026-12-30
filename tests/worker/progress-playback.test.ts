/// <reference types="@cloudflare/vitest-plugin/types" />
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/progress/playback/route";
import { getProgress } from "@/lib/progress/store";

vi.mock("@/db", () => ({ getD1: () => env.DB }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: async () => ({ subject: "viewer" }) }));

const db = env.DB;
function record(payload: object) {
  return POST(new Request("https://unmumble.test/api/progress/playback", {
    method: "POST",
    headers: { Origin: "https://unmumble.test", "Content-Type": "application/json" },
    body: JSON.stringify({ accountId: "viewer", ...payload }),
  }));
}

beforeAll(async () => {
  await applyD1Migrations(db, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
  await db.batch([
    db.prepare(`INSERT INTO users (id,email,display_name,created_at,updated_at)
      VALUES ('viewer','viewer@example.org','A','now','now'),('other','other@example.org','B','now','now')`),
    db.prepare(`INSERT INTO phrases (id,text,pattern,source_type,owner_id,created_at,updated_at)
      VALUES ('mine','hi','hi','custom','viewer','now','now'), ('private','hey','hey','custom','other','now','now')`),
    db.prepare(`INSERT INTO saved_videos (id,user_id,youtube_video_id,created_at,updated_at,resume_seconds)
      VALUES ('v','viewer','abc123abc45','now','now',39), ('v2','other','abc123abc45','now','now',52)`),
  ]);
});

beforeEach(async () => {
  await db.batch([
    db.prepare("DELETE FROM progress_playback_days"),
    db.prepare("DELETE FROM progress_listens"),
    db.prepare("UPDATE saved_videos SET first_played_at = NULL"),
  ]);
});

it("counts a catalog or own phrase once and only updates playback for the viewer’s saved video", async () => {
  for (const phraseId of ["a01", "mine", "mine", "private", "missing"]) {
    expect((await record({ phraseId })).status).toBe(204);
  }
  expect((await record({ videoId: "abc123abc45" })).status).toBe(204);
  const videos = () => db.prepare("SELECT first_played_at, resume_seconds, updated_at FROM saved_videos ORDER BY id").all();
  const first = await videos();
  expect(first.results).toEqual([
    { first_played_at: expect.any(String), resume_seconds: 39, updated_at: "now" },
    { first_played_at: null, resume_seconds: 52, updated_at: "now" },
  ]);
  await record({ videoId: "abc123abc45" });
  expect((await videos()).results).toEqual(first.results);
  const { personal } = await getProgress(db, "viewer", "UTC", new Date());
  expect(personal.badges.find(b => b.id === "listened")?.count).toBe(2);
  expect(personal.badges.find(b => b.id === "videos")?.count).toBe(1);
  expect(personal.practice).toBe(0);
});

it("rejects account switches and untrusted or ambiguous counters", async () => {
  expect((await record({ accountId: "other", phraseId: "a01" })).status).toBe(409);
  for (const payload of [
    {}, { points: 5 }, { videoId: "x" }, { videoId: "abc123abc45", phraseId: "a01" },
    { listened: false }, { listened: true, day: "2025-01-01" }, { timeZone: "Bad/Zone", phraseId: "a01" },
    { listened: true, videoId: "abc123abc45" },
  ]) {
    expect((await record(payload)).status).toBe(400);
  }
});

it("counts real listening once per server-dated local day, including replays and unsaved clips", async () => {
  const timeZone = "Europe/Zagreb";
  const send = async (payload: object) => {
    expect((await record({ timeZone, ...payload })).status).toBe(204);
  };
  const dates = async () => (await db.prepare("SELECT day FROM progress_playback_days ORDER BY day").all()).results;
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date("2026-03-28T22:55:00Z"));
    await send({ phraseId: "private" });
    await send({ phraseId: "missing" });
    expect(await dates()).toEqual([]);
    await send({ phraseId: "mine" });
    await send({ phraseId: "mine" });
    expect(await dates()).toEqual([{ day: "2026-03-28" }]);

    vi.setSystemTime(new Date("2026-03-28T23:10:00Z"));
    await send({ phraseId: "mine" });
    vi.setSystemTime(new Date("2026-03-29T22:10:00Z")); // after the spring clock change
    await send({ videoId: "unsaved0001" });
    vi.setSystemTime(new Date("2026-03-30T22:10:00Z"));
    await send({ listened: true });
    const { personal } = await getProgress(db, "viewer", timeZone, new Date());
    expect(personal).toMatchObject({ streak: 4, practicedToday: true, practice: 0, recall: null });
    expect(personal.badges.find(b => b.id === "listened")?.count).toBe(1);
    expect(personal.badges.find(b => b.id === "videos")?.count).toBe(0);
    expect((await getProgress(db, "other", timeZone, new Date())).personal.streak).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});
