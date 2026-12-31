/// <reference types="@cloudflare/vitest-plugin/types" />
import { applyD1Migrations, createExecutionContext, waitOnExecutionContext, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { GET } from "@/app/api/phrases/route";
import { DeepLError, translateEnglishToNativeLanguage } from "@/lib/deepl";
import { AUTHENTICATED_USER_HEADER, encodeUserContext } from "@/lib/user-context";
import { createBackfillHistory } from "@/lib/vocabulary/backfill-history";
import { fillMissingTranslations } from "@/lib/vocabulary/backfill-translations";
import { scheduleBackfill } from "../../worker/schedule-backfill";

vi.mock("@/lib/deepl", () => ({
  DeepLError: class extends Error {
    constructor(message: string, readonly code: string) { super(message); }
  },
  translateEnglishToNativeLanguage: vi.fn(),
}));

const translate = vi.mocked(translateEnglishToNativeLanguage);
const db = env.DB;
beforeAll(async () => {
  await applyD1Migrations(db, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
});

afterEach(() => {
  translate.mockReset();
  vi.restoreAllMocks();
});

async function learner() {
  const subject = crypto.randomUUID();
  await db.prepare("INSERT INTO users (id,created_at,updated_at) VALUES (?,0,0)").bind(subject).run();
  const request = new Request("https://local.test/api/phrases", {
    headers: { [AUTHENTICATED_USER_HEADER]: encodeUserContext({ subject, email: "", name: "Reader" }) },
  });
  async function add(id: string, text: string, value = "") {
    const phrase = subject + "-" + id;
    await db.batch([
      db.prepare(`
        INSERT INTO phrases (id,text,pattern,translation,source_type,owner_id,card_key,created_at,updated_at)
        VALUES (?, ?, '', ?, 'custom', ?, ?, 0, 0)
      `).bind(phrase, text, value, subject, value ? "t:" + value : ""),
      db.prepare(`
        INSERT INTO phrase_progress (user_id,phrase_id,status,created_at,updated_at)
        VALUES (?, ?, 'to_learn', 0, 0)
      `).bind(subject, phrase),
    ]);
    return phrase;
  }
  async function visit() {
    const response = await GET(request);
    expect(response.status).toBe(200);
    if (!response.headers.has("x-unmumble-backfill")) return;
    const context = createExecutionContext();
    scheduleBackfill(subject, request, context);
    await waitOnExecutionContext(context);
  }
  const meanings = async () => (await db.prepare(
    "SELECT translation FROM phrase_meanings WHERE user_id = ? ORDER BY phrase_id",
  ).bind(subject).all<{ translation: string }>()).results.map(row => row.translation);
  return { subject, add, visit, meanings, request };
}

it("translates a covered group once across three visits and retries on language or group changes", async () => {
  const { subject, add, visit, meanings, request } = await learner();
  await add("a", "Bank");
  const sibling = await add("b", "BANK", "one, two");
  translate.mockResolvedValue(["one"]);
  await visit();
  await visit();
  await visit();
  // A fresh scheduler can reuse the Worker's opaque cache marker.
  const fresh = createBackfillHistory();
  await fillMissingTranslations(db, subject, texts => translate(texts), fresh(subject, request));
  expect(translate).toHaveBeenCalledTimes(1);
  expect(await meanings()).toEqual([]);
  await db.prepare("UPDATE users SET native_language = 'de' WHERE id = ?").bind(subject).run();
  await visit();
  expect(translate).toHaveBeenCalledTimes(2);
  expect(translate.mock.calls.at(-1)?.[2]?.targetLanguage).toBe("de");
  await db.prepare("UPDATE phrases SET translation = 'two', card_key = 't:two' WHERE id = ?").bind(sibling).run();
  await visit();
  expect(translate).toHaveBeenCalledTimes(3);
  expect(await meanings()).toEqual(["one"]);
});

it("coalesces overlapping visits while a provider call is in flight", async () => {
  const { add, visit, meanings } = await learner();
  await add("a", "Wave");
  const pending = Promise.withResolvers<string[]>();
  const started = Promise.withResolvers<void>();
  translate.mockImplementation(() => { started.resolve(); return pending.promise; });
  const first = visit();
  await started.promise;
  try {
    await visit();
    expect(translate).toHaveBeenCalledTimes(1);
  } finally {
    pending.resolve(["hello"]);
    await first;
  }
  expect(await meanings()).toEqual(["hello"]);
});

it("bounds visits and drains the tail when requests alternate between warm and fresh isolates", async () => {
  const { add, visit, meanings, subject, request } = await learner();
  for (let i = 0; i < 10; i++) {
    await add("a" + i, "Covered " + i);
    await add("b" + i, "Covered " + i, "one, two");
  }
  for (let i = 0; i < 13; i++) await add("c" + i, "Tail " + i);
  translate.mockImplementation(async texts => texts.map(() => "one"));
  for (let i = 0; i < 2; i++) {
    await visit();
    const fresh = createBackfillHistory();
    await fillMissingTranslations(db, subject, texts => translate(texts), fresh(subject, request));
  }
  expect(translate.mock.calls.map(([texts]) => texts.length)).toEqual([10, 10, 3]);
  expect(await meanings()).toEqual(Array(13).fill("one"));
});

it("backs off a temporary failure then retries, without losing the remaining work", async () => {
  const { add, visit, meanings } = await learner();
  await add("a", "Failed");
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  translate.mockRejectedValueOnce(new DeepLError("Unavailable", "upstream")).mockResolvedValue(["recovered"]);
  await visit();
  await visit();
  expect(translate).toHaveBeenCalledTimes(1);
  expect(await meanings()).toEqual([]);
  clock.mockReturnValue(now + 60_000);
  await visit();
  expect(await meanings()).toEqual(["recovered"]);
});

it("discards stale responses without recreating a deletion, undoing a clear or overwriting an edit", async () => {
  const { add, visit, meanings } = await learner();
  const deleted = await add("a", "Removed");
  const cleared = await add("b", "Cleared");
  const edited = await add("c", "Edited");
  await add("d", "Unchanged");
  translate.mockImplementation(async texts => {
    await db.batch([
      db.prepare("DELETE FROM phrases WHERE id = ?").bind(deleted),
      db.prepare("UPDATE phrase_progress SET practice_meaning_id = '' WHERE phrase_id = ?").bind(cleared),
      db.prepare("UPDATE phrases SET translation = 'manual' WHERE id = ?").bind(edited),
    ]);
    return texts.map(() => "automatic");
  });
  await visit();
  expect(await meanings()).toEqual(["automatic"]);
  expect(await db.prepare("SELECT translation FROM phrases WHERE id = ?").bind(edited).first("translation")).toBe("manual");
  expect(await db.prepare("SELECT id FROM phrases WHERE id = ?").bind(deleted).first()).toBeNull();
  expect(await db.prepare("SELECT practice_meaning_id FROM phrase_progress WHERE phrase_id = ?")
    .bind(cleared).first("practice_meaning_id")).toBe("");
});

it("does not commit a response after the learner changes their language", async () => {
  const { subject, add, visit, meanings } = await learner();
  await add("a", "Switch");
  translate.mockImplementationOnce(async () => {
    await db.prepare("UPDATE users SET native_language = 'uk' WHERE id = ?").bind(subject).run();
    return ["stale"];
  }).mockResolvedValue(["fresh"]);
  await visit();
  expect(await meanings()).toEqual([]);
  await visit();
  expect(await meanings()).toEqual(["fresh"]);
});

it("isolates a rejected text so valid neighbors can finish on a later visit", async () => {
  const { add, visit, meanings } = await learner();
  await add("a", "Invalid");
  await add("b", "Valid");
  const now = Date.now();
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  translate.mockImplementation(async texts => {
    if (texts.includes("Invalid")) throw new DeepLError("Rejected input", "upstream");
    return texts.map(() => "done");
  });
  await visit();
  clock.mockReturnValue(now + 60_000);
  await visit();
  await visit();
  expect(translate.mock.calls.map(([texts]) => texts)).toEqual([["Invalid", "Valid"], ["Invalid"], ["Valid"]]);
  expect(await meanings()).toEqual(["done"]);
});

it("does not submit malformed or overlong translations and still writes valid siblings", async () => {
  const { add, visit, meanings } = await learner();
  await add("a", "Invalid");
  await add("b", "Huge");
  await add("c", "Valid");
  translate.mockResolvedValue([",", "x".repeat(1_001), "  works  well  "]);
  await visit();
  await visit();
  expect(translate).toHaveBeenCalledTimes(1);
  expect(await meanings()).toEqual(["works well"]);
});
