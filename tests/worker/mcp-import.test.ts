/// <reference types="@cloudflare/vitest-plugin/types" />
import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeAll, expect, it, vi } from "vitest";
import { z } from "zod";
import { importPhrases, importSchema } from "../../lib/agent-tools/import";
import { getImportTargets } from "../../lib/vocabulary/import-targets";
import { createVocabularyMutationPlanner } from "../../lib/vocabulary/mutations";

const user = { subject: "import", email: "import@example.org", name: "Test" };
const mixed = { ...user, subject: "mixed" };
const race = { ...user, subject: "race" };
const bulk = { ...user, subject: "bulk" };

beforeAll(async () => {
  await applyD1Migrations(env.DB, (env as Env & { TEST_MIGRATIONS: D1Migration[] }).TEST_MIGRATIONS);
  const insert = env.DB.prepare("INSERT INTO users (id, created_at, updated_at) VALUES (?, 0, 0)");
  await env.DB.batch([user, mixed, race, bulk].map(({ subject }) => insert.bind(subject)));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("accepts only optional public categories for the whole import", () => {
  const schema = z.object(importSchema);
  const phrases = [{ text: "example" }];
  for (const category of [undefined, "to_learn", "learning", "learned"]) {
    expect(schema.parse({ phrases, category }).category).toBe(category);
  }
  for (const category of ["pick", "learning_now", "learnt", "removed", null]) {
    expect(schema.safeParse({ phrases, category }).success).toBe(false);
  }
});

it("applies the category to new and picked phrases while preserving active progress", async () => {
  await env.DB.prepare(`
    INSERT INTO phrases (id, text, pattern, source_type, owner_id, created_at, updated_at)
    VALUES ('fresh', 'Fresh preset', '', 'preset', NULL, 0, 0),
           ('picked', 'Picked preset', '', 'preset', NULL, 0, 0),
           ('active', 'Active preset', '', 'preset', NULL, 0, 0),
           ('cleared', 'Picked custom', '', 'custom', ?, 0, 0)
  `).bind(mixed.subject).run();
  await env.DB.prepare(`
    INSERT INTO phrase_progress (user_id, phrase_id, status, practice_meaning_id, created_at, updated_at)
    VALUES (?, 'picked', 'pick', NULL, 0, 0), (?, 'active', 'learned', NULL, 1, 2),
           (?, 'cleared', 'pick', '', 0, 0)
  `).bind(mixed.subject, mixed.subject, mixed.subject).run();
  const active = { text: "Active custom", translation: "original" };
  await importPhrases(env.DB, mixed, [active]);
  const result = await importPhrases(env.DB, mixed, [
    { text: "Fresh preset", translation: "one" }, { text: "Picked preset", translation: "two" },
    { text: "Active preset", translation: "three" }, { text: "Picked custom" },
    active, { text: "Fresh custom", translation: "four" },
  ], "learning");
  expect(result).toMatchObject({ added: 4, existing: 2, failed: 0, rows: [
    { phraseId: "fresh" }, { phraseId: "picked" }, { phraseId: "active", status: "existing" },
    { phraseId: "cleared", translationPending: false }, { status: "existing" }, { status: "added" },
  ] });
  const progress = await env.DB.prepare(`
    SELECT p.text, g.status, g.created_at, g.updated_at, g.practice_meaning_id
    FROM phrase_progress g JOIN phrases p ON p.id = g.phrase_id
    WHERE g.user_id = ? ORDER BY p.text
  `).bind(mixed.subject).all();
  expect(progress.results).toMatchObject([
    { text: "Active custom", status: "to_learn" },
    { text: "Active preset", status: "learned", created_at: "1", updated_at: "2" },
    { text: "Fresh custom", status: "learning_now" },
    { text: "Fresh preset", status: "learning_now" },
    { text: "Picked custom", status: "learning_now", practice_meaning_id: "" },
    { text: "Picked preset", status: "learning_now" },
  ]);
});

it("uses progress at write time when the learner changes a card after planning", async () => {
  const entries = [{ text: "Concurrent save", translation: "automatic" }, { text: "Concurrent pick" }];
  await importPhrases(env.DB, race, [{ ...entries[1], translation: "existing" }]);
  const plan = await createVocabularyMutationPlanner(env.DB).planAddEntries(race.subject, { entries }, {
    category: "learned", automaticTranslationRows: [0],
  });
  await importPhrases(env.DB, race, [{ text: entries[0].text }]);
  await env.DB.prepare(`
    UPDATE phrase_progress SET status = CASE WHEN p.text = ? THEN 'learning_now' ELSE 'pick' END,
      practice_meaning_id = ''
    FROM phrases p WHERE user_id = ? AND phrase_id = p.id
  `).bind(entries[0].text, race.subject).run();
  await env.DB.batch(plan.statements);
  const progress = await env.DB.prepare(`
    SELECT p.text, g.status FROM phrase_progress g JOIN phrases p ON p.id = g.phrase_id
    WHERE g.user_id = ? ORDER BY p.text
  `).bind(race.subject).all();
  expect(progress.results).toEqual([
    { text: "Concurrent pick", status: "learnt" },
    { text: "Concurrent save", status: "learning_now" },
  ]);
  expect((await getImportTargets(env.DB, race.subject, [entries[0].text])).get("concurrent save"))
    .toMatchObject([{ cleared: true, translation: "" }]);
});

it("keeps the category across 100 rows with duplicates, independent translations and an invalid row", async () => {
  const first = { text: "bank", translation: "банк", context: "account" };
  const other = { text: "BANK", translation: "берег", context: "river" };
  const rest = Array.from({ length: 96 }, (_, i) => ({ text: "term " + i, translation: "слово " + i }));
  const { phrases, category } = z.object(importSchema).parse({
    category: "learned",
    phrases: [first, other, { text: "x".repeat(241) }, ...rest, { ...first, context: "conflict" }],
  });
  const result = await importPhrases(env.DB, bulk, phrases, category);
  expect(result).toMatchObject({ added: 98, existing: 1, failed: 1 });
  const phraseId = result.rows[0].phraseId;
  expect(result.rows[1]).toMatchObject({ index: 1, status: "added" });
  expect(result.rows[1].phraseId).not.toBe(phraseId);
  expect(result.rows[2]).toMatchObject({ index: 2, status: "error" });
  expect(result.rows[99]).toMatchObject({ index: 99, status: "existing", phraseId, warning: "context_conflict" });
  expect((await getImportTargets(env.DB, bulk.subject, [first.text])).get(first.text))
    .toEqual(expect.arrayContaining([
      expect.objectContaining({ id: phraseId, translation: first.translation, context: first.context }),
      expect.objectContaining({ id: result.rows[1].phraseId, translation: other.translation, context: other.context }),
    ]));
  const counts = await env.DB.prepare(`
    SELECT status, count(*) AS total FROM phrase_progress WHERE user_id = ? GROUP BY status
  `).bind(bulk.subject).all();
  expect(counts.results).toEqual([{ status: "learnt", total: 98 }]);
});

it("matches reordered variants and single translations without combining different cards", async () => {
  const first = { text: "run", translation: "управлять, руководить", context: "They run a café." };
  const second = { text: "RUN", translation: "бегать", context: "I run every day." };
  const result = await importPhrases(env.DB, user, [
    first, second, { ...first, translation: " РУКОВОДИТЬ,   управлять " },
    { ...first, translation: "управлять", context: "They run a gym." },
    { text: "run", translation: "управлять, заведовать" },
  ]);
  expect(result).toMatchObject({ added: 3, existing: 2, failed: 0 });
  const [management, jogging, reordered, single, partial] = result.rows;
  expect(new Set([management.phraseId, jogging.phraseId, partial.phraseId]).size).toBe(3);
  expect(reordered).toMatchObject({ phraseId: management.phraseId, status: "existing" });
  expect(reordered.warning).toBeUndefined();
  expect(single).toMatchObject({ phraseId: management.phraseId, status: "existing", warning: "context_conflict" });
  const translate = vi.spyOn(globalThis, "fetch");
  vi.stubEnv("DEEPL_DEFAULT_API_KEY", "worker-test");
  const again = await importPhrases(env.DB, user, [
    { text: "run", context: second.context }, { text: "run", context: first.context },
  ]);
  expect(translate).not.toHaveBeenCalled();
  expect(again).toMatchObject({ added: 0, existing: 2, failed: 0,
    rows: [{ phraseId: jogging.phraseId }, { phraseId: management.phraseId }] });
  expect(again.rows.every(row => !row.warning && !row.translationPending)).toBe(true);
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
  expect((await getImportTargets(env.DB, user.subject, [text])).get(text))
    .toMatchObject([{ translation: first.translation, context: first.context }]);
});

it("recognizes the fallback context saved on a new untranslated phrase", async () => {
  const text = "pending example";
  const result = await importPhrases(env.DB, user, [
    { text, context: "One" }, { text, context: "One" }, { text, context: "Two" },
  ]);
  expect(result.rows.map(row => row.warning)).toEqual([undefined, undefined, "context_not_saved"]);
  expect(result.rows.every(row => row.translationPending)).toBe(true);
});

it("does not attach a new sentence to an unrelated translation after a translation failure", async () => {
  const text = "ambiguous bank";
  await importPhrases(env.DB, user, [{ text, translation: "банк" }]);
  vi.stubEnv("DEEPL_DEFAULT_API_KEY", "worker-test");
  vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 503 }));
  const result = await importPhrases(env.DB, user, [{ text, context: "We sat on the river bank." }]);
  expect(result).toMatchObject({ added: 0, existing: 1, failed: 0,
    rows: [{ translationPending: true, warning: "context_not_saved" }] });
  expect((await getImportTargets(env.DB, user.subject, [text])).get(text))
    .toMatchObject([{ translation: "банк", context: "" }]);
});

it("can fill a missing context but leaves subsequent changes to explicit edits", async () => {
  const phrase = { text: "separate example", translation: "пример" };
  const existing = { ...phrase, context: "The original." };
  await importPhrases(env.DB, user, [phrase]);
  const fill = await importPhrases(env.DB, user, [existing]);
  expect(fill.rows[0].warning).toBeUndefined();
  const conflict = await importPhrases(env.DB, user, [{ ...phrase, context: "A new example." }]);
  expect(conflict.rows[0].warning).toBe("context_conflict");
  expect((await getImportTargets(env.DB, user.subject, [phrase.text])).get(phrase.text))
    .toMatchObject([{ translation: existing.translation, context: existing.context }]);
});
