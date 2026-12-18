/// <reference types="@cloudflare/vitest-plugin/types" />
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { importPhrases } from "../../lib/mcp/import";
import { getImportTargets } from "../../lib/vocabulary/import-targets";

const user = { subject: "import", email: "import@example.org", name: "Test" };

beforeAll(async () => {
  await applyD1Migrations(env.DB, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
  await env.DB.prepare("INSERT INTO users (id, created_at, updated_at) VALUES (?, 0, 0)").bind(user.subject).run();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("batches 50 distinct texts per context and leaves excess requests pending", async () => {
  vi.stubEnv("DEEPL_DEFAULT_API_KEY", "worker-test");
  const requests: { text: string[]; context: string }[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (_, init) => {
    const body = JSON.parse(String(init?.body));
    requests.push(body);
    return Response.json({ translations: body.text.map((text: string) => ({ text: "translated " + text })) });
  });
  const shared = Array.from({ length: 51 }, (_, i) => ({ text: "batch " + i, context: "shared" }));
  const separate = Array.from({ length: 9 }, (_, i) => ({ text: "single " + i, context: "example " + i }));
  const result = await importPhrases(env.DB, user, [...shared, { text: "BATCH 0", context: "shared" }, ...separate]);
  expect(requests).toHaveLength(10);
  expect(requests.slice(0, 2)).toMatchObject([
    { text: shared.slice(0, 50).map(row => row.text), context: "shared" },
    { text: ["batch 50"], context: "shared" },
  ]);
  expect(result).toMatchObject({ added: 60, existing: 1, failed: 0 });
  expect(result.rows.filter(row => row.translationPending)).toEqual([expect.objectContaining({ index: 60 })]);
});

it("keeps the original example after a failed translation and a normalized meaning conflict", async () => {
  vi.stubEnv("DEEPL_DEFAULT_API_KEY", "worker-test");
  const translate = vi.spyOn(globalThis, "fetch")
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ translations: [{ text: "БАНК" }] }));
  const text = "sample bank";
  const first = { text, translation: "банк", context: "I left the bank." };
  const result = await importPhrases(env.DB, user, [
    first, { text, context: "We sat on the river bank." }, { text, context: "The bank is closed." },
  ]);
  expect(translate).toHaveBeenCalledTimes(2);
  expect(result).toMatchObject({ added: 1, existing: 2, failed: 0, rows: [
    { translationPending: false },
    { translationPending: true, warning: "context_not_saved" },
    { translationPending: false, warning: "context_conflict" },
  ] });
  expect((await getImportTargets(env.DB, user.subject, [text])).get(text)?.meanings)
    .toEqual([{ translation: first.translation, context: first.context }]);
});

it("recognizes the fallback context saved on a new untranslated phrase", async () => {
  const text = "pending example";
  const result = await importPhrases(env.DB, user, [
    { text, context: "One" }, { text, context: "One" }, { text, context: "Two" },
  ]);
  expect(result.rows.map(row => row.warning)).toEqual([undefined, undefined, "context_not_saved"]);
  expect(result.rows.every(row => row.translationPending)).toBe(true);
});

it("can fill a missing context but leaves subsequent changes to explicit edits", async () => {
  const phrase = { text: "separate example", translation: "пример" };
  const existing = { ...phrase, context: "The original." };
  await importPhrases(env.DB, user, [phrase]);
  const fill = await importPhrases(env.DB, user, [existing]);
  expect(fill.rows[0].warning).toBeUndefined();
  const conflict = await importPhrases(env.DB, user, [{ ...phrase, context: "A new example." }]);
  expect(conflict.rows[0].warning).toBe("context_conflict");
  expect((await getImportTargets(env.DB, user.subject, [phrase.text])).get(phrase.text)?.meanings)
    .toEqual([{ translation: existing.translation, context: existing.context }]);
});
