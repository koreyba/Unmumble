/// <reference types="@cloudflare/vitest-plugin/types" />
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, expect, it, vi } from "vitest";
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
  for (const payload of [{}, { points: 5 }, { videoId: "x" }, { videoId: "abc123abc45", phraseId: "a01" }]) {
    expect((await record(payload)).status).toBe(400);
  }
});
