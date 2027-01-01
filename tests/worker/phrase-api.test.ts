/// <reference types="@cloudflare/vitest-plugin/types" />
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { DELETE, GET, PATCH, POST, PUT } from "@/app/api/phrases/route";
import { AUTHENTICATED_USER_HEADER, encodeUserContext } from "@/lib/user-context";
import { DeepLError, translateEnglishToNativeLanguage } from "@/lib/deepl";

vi.mock("@/lib/deepl", () => ({
  DeepLError: class extends Error {},
  translateEnglishToNativeLanguage: vi.fn(),
}));

const url = "https://local.test/api/phrases";
const user = { subject: "api", email: "api@example.org", name: "Learner" };
const db = env.DB;
function request(method = "GET", data?: object, search = "", headers = {}) {
  return new Request(url + search, {
    method,
    headers: { [AUTHENTICATED_USER_HEADER]: encodeUserContext(user), ...headers },
    body: data && JSON.stringify(data),
  });
}

beforeAll(async () => {
  await applyD1Migrations(db, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
});

beforeEach(async () => {
  vi.resetAllMocks();
  await db.batch([
    db.prepare("DELETE FROM users WHERE id IN ('api', 'other')"),
    db.prepare("INSERT INTO users (id, created_at, updated_at) VALUES ('api',0,0), ('other',0,0)"),
  ]);
});

it("requires a user for every method before parsing a payload", async () => {
  for (const handle of [GET, POST, PUT, PATCH, DELETE]) {
    const response = await handle(new Request(url));
    expect(response.status).toBe(401);
    expect(response.headers.get("cache-control")).toBe("no-store");
  }
});

it("revalidates only the private list and exports only the current learner's active cards", async () => {
  const values = { text: "Take off", translation: "depart", context: "At the airport" };
  const created = await POST(request("POST", values));
  expect(created.status).toBe(201);
  const { id } = await created.json() as { id: string };
  const list = await GET(request());
  const tag = list.headers.get("etag")!;
  expect(list.headers.get("cache-control")).toBe("private, no-cache");
  expect(tag).toMatch(/^W\/"phrases-api-[a-f0-9]{16}"$/);
  expect(await list.json()).toMatchObject({
    user: { id: "api", email: user.email, name: user.name, legacyStateAvailable: false },
    phrases: expect.arrayContaining([expect.objectContaining({ ...values, id, status: "to_learn" })]),
  });
  const headers = { "if-none-match": tag };
  const cached = await GET(request("GET", undefined, "", headers));
  expect(cached.status).toBe(304);
  expect(await cached.text()).toBe("");
  expect(cached.headers.get("etag")).toBe(tag);
  await db.prepare("UPDATE phrase_progress SET status = 'learned' WHERE phrase_id = ?").bind(id).run();
  const changed = await GET(request("GET", undefined, "", headers));
  expect(changed.status).toBe(200);
  expect(changed.headers.get("etag")).not.toBe(tag);
  const download = await GET(request("GET", undefined, "?export=words", headers));
  expect(download.headers.get("cache-control")).toBe("private, no-store");
  expect(download.headers.get("content-disposition")).toBe('attachment; filename="unmumble-words.json"');
  expect(await download.json()).toEqual({ words: [{ ...values, status: "learnt" }] });
  expect(translateEnglishToNativeLanguage).not.toHaveBeenCalled();
});

it("removing a catalog phrase and undoing it keeps its queue position and personal translation", async () => {
  const id = "library-toggle";
  await db.prepare(`INSERT INTO phrases (id, text, pattern, source_type, created_at, updated_at)
    VALUES (?, 'tell me more', 'tell me more', 'preset', 'now', 'now')`).bind(id).run();
  vi.mocked(translateEnglishToNativeLanguage).mockResolvedValue(["расскажи подробнее"]);
  const original = { id, status: "learnt", updated_at: "2025-01-03T17:14:32.000Z" };
  expect((await PATCH(request("PATCH", original))).status).toBe(200);
  const previous = { ...original, text: "tell me more", translation: "расскажи подробнее", context: "" };
  const remove = (status: string) => DELETE(request("DELETE", { previous: { ...previous, status } }, "?id=" + id));
  expect((await remove("to_learn")).status).toBe(409);
  expect((await remove(original.status)).status).toBe(200);
  const restored = await PATCH(request("PATCH", original));
  expect(restored.status).toBe(200);
  const detail = await GET(request("GET", undefined, "?id=" + id));
  expect(await detail.json()).toMatchObject({
    phrases: [{ ...original, translation: "расскажи подробнее" }],
  });
  expect(translateEnglishToNativeLanguage).toHaveBeenCalledTimes(1);
});

it("sanitizes example metadata, orders it and excludes other learners on detail reads", async () => {
  const saved = await POST(request("POST", { text: "Move", translation: "shift" }));
  const { id } = await saved.json() as { id: string };
  const example = db.prepare(`
    INSERT INTO phrase_examples (id, user_id, phrase_id, provider, external_id, query, metadata, created_at)
    VALUES (?, ?, ?, 'tatoeba', ?, 'Move', ?, ?)
  `);
  await db.batch([
    example.bind("old", "api", id, "old", "broken", "1"),
    example.bind("new", "api", id, "new", JSON.stringify({ author: "writer", license: 3, secret: "x" }), "2"),
    example.bind("foreign", "other", id, "foreign", "{}", "3"),
  ]);
  const detail = await GET(request("GET", undefined, "?id=" + id));
  expect(detail.headers.has("x-unmumble-backfill")).toBe(false);
  const payload = await detail.json() as { examples: object[] };
  const common = { phrase_id: id, provider: "tatoeba", query: "Move", caption: "", accent: "" };
  expect(payload.examples).toEqual([
    { ...common, id: "new", external_id: "new", created_at: "2", metadata: { author: "writer" } },
    { ...common, id: "old", external_id: "old", created_at: "1", metadata: {} },
  ]);
});

it("rejects supplied catalog metadata and preserves a pending phrase on provider failure", async () => {
  expect((await POST(request("POST", { text: "Run", analysis: {} }))).status).toBe(400);
  vi.mocked(translateEnglishToNativeLanguage).mockRejectedValue(new DeepLError("Offline", "upstream"));
  const created = await POST(request("POST", { text: "Try again", context: "Later" }));
  expect(created.status).toBe(201);
  expect(await created.json()).toMatchObject({ translation: "", translationPending: true, context: "Later" });
  const list = await GET(request());
  const matched = await GET(request("GET", undefined, "", { "if-none-match": list.headers.get("etag")! }));
  expect(matched.status).toBe(200);
  expect(matched.headers.get("x-unmumble-backfill")).toBe("1");
  expect(translateEnglishToNativeLanguage).toHaveBeenCalledTimes(1);
});

it("checks the Practice account before reading or changing the phrase, including shared catalog cards", async () => {
  const other = { "X-Practice-Account": "other" };
  for (const [method, handle] of Object.entries({ GET, POST, PUT, PATCH, DELETE })) {
    const response = await handle(request(method, method === "GET" ? undefined : {}, "", other));
    expect(response.status, method).toBe(409);
    expect(await response.json()).toMatchObject({ code: "review_account_changed" });
  }
  const created = await POST(request("POST", { text: "Take off", translation: "depart" }, "", { "X-Practice-Account": "api" }));
  expect(created.status).toBe(201);
});

it("keeps the expected account on mobile phrase writes without changing the saved JSON", async () => {
  const { nativeFetch } = await import("../../mobile/src/transport.js");
  const { reviewAccountHeaders } = await import("../../lib/vocabulary/review-request");
  const text = JSON.stringify({ text: "Take off", translation: "depart" });
  const mobile = nativeFetch({
    async request({ path, method, body }: { path: string; method: string; body: string }) {
      expect(body).toBe(text);
      expect(path).not.toContain("other");
      const response = await POST(request(method, JSON.parse(body), new URL(path, url).search));
      return { status: response.status, body: await response.text() };
    },
  }, new URL("https://localhost/"), () => { throw new Error("unexpected browser request"); });
  const add = (id: string) => mobile("/api/phrases", { method: "POST", headers: reviewAccountHeaders(id), body: text });
  expect((await add("other")).status).toBe(409);
  expect((await add("api")).status).toBe(201);
});
