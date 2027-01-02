/// <reference types="@cloudflare/vitest-plugin/types" />
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, expect } from "vitest";
import { DELETE, GET, POST } from "@/app/api/videos/route";
import { ensureUser } from "@/lib/auth";
import type { GuestSavedVideo } from "@/lib/guest-library";
import { AUTHENTICATED_USER_HEADER, encodeUserContext } from "@/lib/user-context";
import type { normalizeStoredVideoProgress } from "@/lib/video-history";

export const endpoint = "https://unmumble.test/api/videos";
export const db = env.DB;
export const owner = "video-owner";
export const other = "video-other";
const identity = (subject: string) => ({ subject, email: `${subject}@example.org`, name: subject });
const headers = (subject: string) => ({ [AUTHENTICATED_USER_HEADER]: encodeUserContext(identity(subject)) });
type Video = GuestSavedVideo & { progress: ReturnType<typeof normalizeStoredVideoProgress> };

export function setupVideoFixtures() {
  beforeAll(async () => {
    await applyD1Migrations(db, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
    await ensureUser(identity(owner));
    await ensureUser(identity(other));
  });
  beforeEach(async () => {
    await db.batch([
      db.prepare("DELETE FROM saved_videos WHERE user_id IN (?, ?)").bind(owner, other),
      db.prepare(`
        INSERT INTO phrases (id, text, pattern, source_type, owner_id, created_at, updated_at)
        VALUES ('video-origin', 'my phrase', '', 'custom', ?, 'now', 'now')
        ON CONFLICT(id) DO NOTHING
      `).bind(owner),
    ]);
  });
}

export function get(subject = owner, etag = "", search = "") {
  const request = new Request(endpoint + search, { headers: headers(subject) });
  if (etag) request.headers.set("if-none-match", etag);
  return GET(request);
}

export async function list(subject = owner, etag = "") {
  const response = await get(subject, etag);
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toContain("application/json");
  expect(response.headers.get("cache-control")).toBe("private, no-cache");
  const tag = response.headers.get("etag")!;
  expect(tag).toMatch(/^W\/"[^"]+"$/);
  return { etag: tag, ...(await response.json<{ videos: Video[] }>()) };
}

export function postBody(body: string, subject = owner) {
  return POST(new Request(endpoint, { method: "POST", headers: headers(subject), body }));
}

export function post(payload: object = {}, subject = owner) {
  return postBody(JSON.stringify({
    videoId: "abc123abc45", originQuery: "word", restoreQuery: "the word", restoreAnchorTime: 0,
    ...payload,
  }), subject);
}

export async function save(payload: object = {}, subject = owner, expectedStatus = 201) {
  const response = await post(payload, subject);
  expect(response.status).toBe(expectedStatus);
  expect(response.headers.get("cache-control")).toBe("no-store");
  const { created, video } = await response.json<{ created: boolean; video: Video }>();
  expect(created).toBe(expectedStatus === 201);
  return video;
}

export function remove(id: string, subject = owner) {
  return DELETE(new Request(`${endpoint}?id=${encodeURIComponent(id)}`, { method: "DELETE", headers: headers(subject) }));
}
